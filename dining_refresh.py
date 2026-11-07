#!/usr/bin/env python3
"""Refresh the dining data built into MagicCompanion.html.

What it does
  1. Reads Disney's dining index (https://disneyworld.disney.go.com/dining/) and collects every restaurant page in the four
     theme parks together with Disney's own restaurant ID (e.g. 90001819 = Liberty Tree Tavern).
  2. Reads each park's restaurant list from ThemeParks.wiki, whose "externalId" is that same Disney ID, so every restaurant
     in the app is matched to its Disney page exactly (no guessing from the name).
  3. Downloads each restaurant's menu from the feed Disney's own menu pages use
     (/dining/dinemenu/api/menu?searchTerm=<ID>) and keeps a compact copy.
  4. Checks every Disney restaurant link and every TouringPlans review link in the page and reports any that are broken.
  5. Writes the result into MagicCompanion.html between the DINING-DATA markers.
  6. For every ride, show and character experience in the four parks: Disney's one-line description, a few photos and
     the height requirement, written between the RIDE-DATA markers. Attractions change rarely, so a page is only
     re-read when its saved copy is over a week old (add --full to re-read them all).

Why a script: Disney's menu feed only answers requests coming from Disney's own website (CORS), so a page opened on a phone
cannot read it directly. Run this once a day (by hand, cron, or a scheduled task) to keep the menus current.

Usage:  python3 dining_refresh.py [path/to/MagicCompanion.html]
Needs only the Python 3 standard library.
"""
import gzip, html, json, re, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
FULL = "--full" in sys.argv
PAGE = ARGS[0] if ARGS else "MagicCompanion.html"
DISNEY = "https://disneyworld.disney.go.com"
TPW = "https://api.themeparks.wiki/v1/entity/{}/children"
PARKS = {  # ThemeParks.wiki park id -> Disney dining URL segment
    "75ea578a-adc8-4116-a54d-dccb60765ef9": "magic-kingdom",
    "47f90d2c-e191-4239-a466-5892ef59a88b": "epcot",
    "288747d1-8b4f-4a64-867e-ea7c9b27bad8": "hollywood-studios",
    "1c84a229-8862-4648-9c71-378ddd2c7693": "animal-kingdom",
}
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


def get(url, tries=3):
    """Return (status, body text). Retries network errors and 5xx/429 a couple of times."""
    for i in range(tries):
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en-US", "Accept-Encoding": "gzip"})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                raw = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                return r.status, raw.decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and i < tries - 1:
                time.sleep(2 * (i + 1)); continue
            return e.code, ""
        except Exception:
            if i < tries - 1:
                time.sleep(2 * (i + 1)); continue
            return 0, ""
    return 0, ""


def norm(s):
    s = re.sub(r"[’'`™®©]", "", (s or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def disney_index():
    """facility id -> Disney path, for restaurants in the four parks."""
    st, page = get(DISNEY + "/dining/")
    if st != 200:
        sys.exit(f"Could not read Disney's dining index (HTTP {st}).")
    out = {}
    park_re = "|".join(PARKS.values())
    for m in re.finditer(r'data-entity-id="(\d+);entityType=[^"]*"(.{0,1500}?)href="(/dining/(' + park_re + r')/[a-z0-9-]+/)"', page, re.S):
        out.setdefault(m.group(1), m.group(3))
    return out


def compact_menu(j):
    """[{label, groups:[{name, items:[[title, price, description]]}]}] with empty bits dropped."""
    periods = []
    for p in j.get("mealPeriods") or []:
        groups = []
        for g in p.get("groups") or []:
            items = []
            for it in g.get("items") or []:
                title = (it.get("title") or "").strip()
                if not title:
                    continue
                prices = [x.get("withoutTax") for x in it.get("prices") or [] if isinstance(x.get("withoutTax"), (int, float))]
                if prices:
                    lo, hi = min(prices), max(prices)
                    price = f"${lo:,.2f}" if lo == hi else f"${lo:,.2f}–${hi:,.2f}"
                else:
                    price = ""
                items.append([title, price, (it.get("description") or "").strip()])
            if items:
                groups.append({"name": (g.get("name") or "").strip(), "items": items})
        if groups:
            periods.append({"label": p.get("label") or p.get("name") or "Menu", "groups": groups})
    return periods


IMG_RE = re.compile(r'https://cdn1\.parksmedia\.wdprapps\.disney\.com/resize/mwImage/1/630/354/75/[^"\'\s)<>]+?\.(?:jpg|jpeg|png)')
TP = "https://touringplans.com"


def txt(s):
    s = re.sub(r"<br\s*/?>", ", ", s or "")
    s = html.unescape(re.sub(r"<[^>]+>", " ", s))
    return re.sub(r"\s+", " ", s).strip(" ,")


def disney_extra(path):
    """Photos (Disney's own gallery for the restaurant) and Disney's short description."""
    st, page = get(DISNEY + path)
    if st != 200:
        return [], ""
    imgs, seen = [], set()
    for u in IMG_RE.findall(page):
        if "/dining/" not in u or "guest-services" in u or u.endswith("-sq.jpg"):
            continue
        key = u.split("/75/", 1)[1]
        if key not in seen:
            seen.add(key); imgs.append(u)
    m = re.search(r'<meta name="description" content="([^"]*)"', page)
    return imgs[:8], html.unescape(m.group(1)).strip() if m else ""


PARK_NAMES = r"(?:Disney['’]s\s+)?(?:Magic Kingdom|EPCOT|Epcot|Hollywood Studios|Animal Kingdom)(?:\s+[Tt]heme)?(?:\s+[Pp]ark)?"


def trim_desc(desc):
    """Disney's page description minus its search-engine tail ("… at Space Mountain in Magic Kingdom park at Walt Disney
    World Resort near Orlando, Florida.")."""
    d = re.sub(r"\s+", " ", html.unescape(desc or "")).strip()
    full = d
    wdw = r"(?:,?\s+located\s+(?:at|in)|,\s+part\s+of|,?\s*—\s*(?:at|in)|,?\s+(?:at|in|near))\s+(?:the\s+)?Walt Disney World(?:\s+Resort)?(?:,?\s+(?:near|in)\s+(?:Orlando,?\s+)?Florida)?(?=\.|\s+(?:where|that|which)\b)"
    d = re.sub(wdw, "", d)
    d = re.sub(r",?\s+near Orlando,?\s+Florida(?=\.)", "", d)
    # "… at Space Mountain in Magic Kingdom park." -> drop the place name too, but only a plain capitalized name (no commas)
    d = re.sub(r",?\s+(?:at|in|inside)\s+(?:the\s+)?[A-Z][\w’'&:\- ]{0,50}?(?:,\s+located)?\s+(?:in|at)\s+" + PARK_NAMES + r"(?=\.)", "", d)
    d = re.sub(r",?\s+(?:located\s+)?(?:in|at)\s+" + PARK_NAMES + r"(?=\.)", "", d)
    return d if len(d) >= 40 else full


def disney_things_index():
    """Disney ID -> page path for attractions and entertainment in the four parks."""
    out = {}
    park_re = "|".join(PARKS.values())
    for kind in ("attractions", "entertainment"):
        st, page = get(f"{DISNEY}/{kind}/")
        if st != 200:
            continue
        for m in re.finditer(r'data-entity-id="(\d+);entityType=[^"]*"(.{0,1500}?)href="(/(?:attractions|entertainment)/(' + park_re + r')/[a-z0-9-]+/)"', page, re.S):
            out.setdefault(m.group(1), m.group(3))
    return out


def thing_page(path):
    """Description, up to 4 photo paths (sized by the app) and the height requirement from an attraction page."""
    st, page = get(DISNEY + path)
    if st != 200:
        return None
    m = re.search(r'<meta name="description" content="([^"]*)"', page)
    desc = trim_desc(m.group(1)) if m else ""
    seen, hero, gallery = set(), [], []
    for u in IMG_RE.findall(page):
        if not re.search(r"/(?:attractions|entertainment)/", u) or u.endswith("-sq.jpg"):
            continue
        key = u.split("/75/", 1)[1]
        if key in seen:
            continue
        seen.add(key)
        (gallery if "/gallery/" in key else hero).append(key)
    h = re.search(r'"name":"height","icon":"[^"]*","facets":\[\{"name":"([^"]+)"', page)
    height = h.group(1) if h and not re.search(r"any height", h.group(1), re.I) else ""
    return {"d": desc, "i": (hero + gallery)[:4], "h": height}


def tp_menu(html_text):
    """TouringPlans menu page -> [[section name, [[title, price, description], ...]], ...]"""
    out = []
    parts = re.split(r'<div id="[^"]+" class="flex items-center justify-center gap-2[^"]*">', html_text)[1:]
    for part in parts:
        name = re.match(r'\s*<div[^>]*>(.*?)</div>', part, re.S)
        name = re.sub(r"\s*\(\d+\)\s*$", "", txt(name.group(1))) if name else ""
        items = []
        for it in re.split(r'<div class="item ', part)[1:]:
            t = re.search(r'font-eucliarBold">(.*?)</div>', it, re.S)
            d = re.search(r'class="textpad">(.*?)</div>', it, re.S)
            pr = re.search(r'<div class="price[^"]*">(.*?)</div>\s*</div>', it, re.S)
            if t and txt(t.group(1)):
                items.append([txt(t.group(1)), txt(pr.group(1)) if pr else "", txt(d.group(1)) if d else ""])
        if items:
            out.append([name, items])
    return out


def tp_extra(seg, slug):
    """Facts, rating and menus from a TouringPlans restaurant page."""
    base = f"{TP}/{seg}/dining/{slug}"
    st, page = get(base)
    if st != 200:
        return None
    r = {}
    m = re.search(r'Ranked #(\d+) of (\d+) ([A-Za-z ]+?) Options', txt(page))
    if m:
        r["rank"] = f"#{m.group(1)} of {m.group(2)} {m.group(3).strip().lower()} options at Walt Disney World"
    m = re.search(r"data-toggle-target='toggleable'>\s*<div[^>]*>(.*?)</div>", page[page.find(">At a Glance</h5>"):], re.S) if ">At a Glance</h5>" in page else None
    if m:
        b = txt(m.group(1))
        if b and "<" not in b and "class=" not in b:
            r["blurb"] = b
    m = re.search(r'(\d+)% \(Based on ([\d,]+) surveys\)', txt(page))
    if m:
        r["rating"] = f"{m.group(1)}% thumbs-up ({m.group(2)} surveys)"
    facts = []
    for lab, body in re.findall(r'<span class="uppercase text-xs">(.*?)</span>\s*<div[^>]*>(.*?)</div>\s*</div>', page, re.S):
        lab = txt(lab)
        if lab in ("Location", "Parking", "Wine List") or not lab:
            continue
        li = re.findall(r"<li[^>]*>(.*?)</li>", body, re.S)
        v = "; ".join(txt(x) for x in li) if li else txt(body)
        if v:
            facts.append([lab, v])
    r["facts"] = facts
    prices = re.findall(r"(Adult|Child) (Breakfast|Lunch|Dinner|Brunch) Price\s*\$\s*([\d.]+)", txt(page))
    r["prices"] = [[f"{a} {b.lower()}", "$" + c] for a, b, c in prices]
    menus = []
    for mp in dict.fromkeys(re.findall(r'href="(/' + re.escape(seg) + r'/dining/' + re.escape(slug) + r'/menus/[a-z0-9_-]+)"', page)):
        st2, mh = get(TP + mp)
        secs = tp_menu(mh) if st2 == 200 else []
        if secs:
            menus.append([mp.rsplit("/", 1)[1].replace("-", " ").replace("_", " ").title(), secs])
    # same packing as the Disney menus: unique sections once, each meal period lists section numbers
    sections, seen, plist = [], {}, []
    for label, secs in menus:
        nums = []
        for sec in secs:
            key = json.dumps(sec, ensure_ascii=False)
            if key not in seen:
                seen[key] = len(sections); sections.append(sec)
            nums.append(seen[key])
        plist.append([label, nums])
    if plist:
        r["menu"] = [sections, plist]
    r["url"] = base
    return r


def main():
    src = open(PAGE, encoding="utf-8").read()
    print("Reading Disney's dining index…")
    index = disney_index()
    print(f"  {len(index)} theme-park restaurant pages listed by Disney")

    print("Matching ThemeParks.wiki restaurants by Disney ID…")
    rest = {}            # tpw id -> {n, f, p}
    things = {}          # tpw id -> {n, f} for rides, shows and character experiences
    for pid, seg in PARKS.items():
        st, body = get(TPW.format(pid))
        if st != 200:
            sys.exit(f"ThemeParks.wiki park list failed (HTTP {st}).")
        for c in json.loads(body).get("children", []):
            if c.get("entityType") in ("ATTRACTION", "SHOW"):
                things[c["id"]] = {"n": c.get("name", ""), "f": (c.get("externalId") or "").split(";")[0]}
            if c.get("entityType") != "RESTAURANT":
                continue
            fid = (c.get("externalId") or "").split(";")[0]
            rest[c["id"]] = {"n": c.get("name", ""), "f": fid, "park": pid, "p": index.get(fid, "")}
    unmatched = [r for r in rest.values() if not r["p"]]

    # Restaurants that Disney lists but ThemeParks.wiki doesn't: keep them so name lookups still find a page.
    known = {r["f"] for r in rest.values()}
    extra = {fid: path for fid, path in index.items() if fid not in known}

    print("Checking Disney restaurant links…")
    paths = sorted({r["p"] for r in rest.values() if r["p"]} | set(extra.values()))
    with ThreadPoolExecutor(6) as ex:
        codes = dict(zip(paths, ex.map(lambda p: get(DISNEY + p)[0], paths)))
    bad_disney = [p for p, c in codes.items() if c != 200]
    for r in rest.values():
        if r["p"] in bad_disney:
            r["p"] = ""

    print("Downloading menus…")
    fids = sorted({r["f"] for r in rest.values() if r["f"]} | set(extra))
    def menu(fid):
        st, body = get(f"{DISNEY}/dining/dinemenu/api/menu?searchTerm={fid}")
        if st != 200 or not body:
            return fid, "", None
        try:
            j = json.loads(body)
            return fid, j.get("name") or "", compact_menu(j)
        except ValueError:
            return fid, "", None
    menus, extra_named = {}, {}
    with ThreadPoolExecutor(4) as ex:
        for fid, name, m in ex.map(menu, fids):
            if m:
                menus[fid] = m
            # restaurants Disney lists but ThemeParks.wiki doesn't: keep them so a name lookup still finds the page
            if fid in extra and name:
                extra_named[norm(name)] = {"n": name, "f": fid, "p": extra[fid]}

    print("Checking TouringPlans review links…")
    tp_links = sorted(set(re.findall(r"^[^|\n]+\|\d+\|[A-Z]\|[TQ]\|([a-z0-9-]+)\|", src, re.M)))
    tp_park = {}
    for block in re.finditer(r"\[PARKS\[(\d)\]\.id\]: `(.*?)`", src, re.S):
        seg = list(PARKS.values())[int(block.group(1))]
        for line in block.group(2).split("\n"):
            f = line.split("|")
            if len(f) >= 5:
                tp_park[f[4]] = seg
    def tp_check(slug):
        return slug, get(f"https://touringplans.com/{tp_park.get(slug, '')}/dining/{slug}")[0]
    with ThreadPoolExecutor(4) as ex:
        tp_codes = dict(ex.map(tp_check, tp_links))
    bad_tp = sorted(s for s, c in tp_codes.items() if c != 200)


    # Per-restaurant page content: Disney's photos + description, TouringPlans facts and menus.
    tp_table = {}   # park segment -> [(keys, slug)]
    for block in re.finditer(r"\[PARKS\[(\d)\]\.id\]: `(.*?)`", src, re.S):
        seg = list(PARKS.values())[int(block.group(1))]
        for line in block.group(2).split("\n"):
            f = line.split("|")
            if len(f) >= 5:
                tp_table.setdefault(seg, []).append(([norm(x) for x in f[0].split("/")], f[4]))
    def tp_slug(seg, name):
        n, best, bl = norm(name), None, 0
        for keys, slug in tp_table.get(seg, []):
            for k in keys:
                if (n == k or k in n or (len(n) > 5 and n in k)) and len(k) > bl:
                    best, bl = slug, len(k)
        return best
    print("Collecting restaurant pages (photos, TouringPlans facts and menus)…")
    jobs = {}
    for r in rest.values():
        if r["f"] and r["f"] not in jobs:
            seg = PARKS[r["park"]]
            jobs[r["f"]] = (r["p"], seg, tp_slug(seg, r["n"]))
    def page_job(item):
        fid, (path, seg, slug) = item
        out = {}
        try:
            if path:
                imgs, desc = disney_extra(path)
                if imgs: out["img"] = imgs
                if desc: out["desc"] = desc
            if slug and slug not in bad_tp:
                t = tp_extra(seg, slug)
                if t: out["tp"] = t
        except Exception as e:
            print("  skipped", fid, e)
        return fid, out
    with ThreadPoolExecutor(5) as ex:
        pages = {fid: o for fid, o in ex.map(page_job, jobs.items()) if o}

    # Menus: only for restaurants the app shows. Meal periods often repeat the same section (e.g. the drinks list at lunch
    # and dinner), so each restaurant keeps a list of unique sections and every period points at them by number:
    #   menus[id] = [ [[section name, [[title, price, description], ...]], ...],  [[period label, [section numbers]], ...] ]
    shown = {r["f"] for r in rest.values()}
    packed = {}
    for fid, periods in menus.items():
        if fid not in shown:
            continue
        sections, seen, plist = [], {}, []
        for per in periods:
            nums = []
            for g in per["groups"]:
                key = json.dumps([g["name"], g["items"]], ensure_ascii=False)
                if key not in seen:
                    seen[key] = len(sections); sections.append([g["name"], g["items"]])
                nums.append(seen[key])
            plist.append([per["label"], nums])
        packed[fid] = [sections, plist]

    # Safety check: if Disney refused most requests (blocked or rate-limited, e.g. on a hosting build server), keep the
    # menus and links already saved in the page instead of replacing them with a near-empty set. Exit code 2 = skipped.
    if len(packed) < 0.6 * max(1, len(rest)) or sum(1 for r in rest.values() if r["p"]) < 0.6 * max(1, len(rest)):
        print(f"Only {len(packed)} menus / {sum(1 for r in rest.values() if r['p'])} links came back for {len(rest)} "
              "restaurants. Disney may be blocking this connection, so the page was left unchanged.")
        sys.exit(2)

    data = {
        "checked": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "byId": {k: {"n": v["n"], "f": v["f"], "p": v["p"]} for k, v in rest.items()},
        "byName": extra_named,
        "badTp": bad_tp,
    }
    print("Collecting ride and show pages (description, photos, height)…")
    old_rides = {}
    m = re.search(r"/\*RIDE-DATA-START\*/const RIDES = (.*?);/\*RIDE-DATA-END\*/", src, re.S)
    if m:
        try:
            old_rides = json.loads(m.group(1)).get("byId", {})
        except ValueError:
            old_rides = {}
    tindex = disney_things_index()
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    week_ago = datetime.fromtimestamp(time.time() - 7 * 86400, timezone.utc).strftime("%Y-%m-%d")
    rides_out, todo = {}, []
    for tid, t in things.items():
        path = tindex.get(t["f"])
        if not path:
            continue
        o = old_rides.get(tid)
        if o and not FULL and o.get("c", "") >= week_ago and o.get("p") == path:
            rides_out[tid] = o
        else:
            todo.append((tid, path))
    def thing_job(item):
        tid, path = item
        try:
            return tid, path, thing_page(path)
        except Exception:
            return tid, path, None
    with ThreadPoolExecutor(5) as ex:
        for tid, path, info in ex.map(thing_job, todo):
            if info and (info["d"] or info["i"]):
                rides_out[tid] = {**info, "p": path, "c": today}
            elif tid in old_rides:
                rides_out[tid] = old_rides[tid]          # keep the last good copy if Disney didn't answer
    print(f"  {len(rides_out)} of {len(things)} rides and shows matched to a Disney page ({len(todo)} read now)")

    def put(src, start, end, text):
        if start not in src or end not in src:
            sys.exit(f"Marker {start} not found in the page.")
        a, b = src.index(start) + len(start), src.index(end)
        return src[:a] + text + src[b:]
    js = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    menu_json = json.dumps(packed, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    src = put(src, "/*DINING-DATA-START*/", "/*DINING-DATA-END*/", "const DINING = " + js + ";")
    if len(rides_out) >= 0.5 * max(1, len(old_rides)):     # don't replace a good set with a near-empty one
        rides_js = json.dumps({"byId": rides_out}, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
        src = put(src, "/*RIDE-DATA-START*/", "/*RIDE-DATA-END*/", "const RIDES = " + rides_js + ";")
    # The menus sit in a JSON block that the page reads only when a menu is first opened, so they don't slow start-up.
    src = put(src, "<!--MENU-DATA-START-->", "<!--MENU-DATA-END-->",
              '<script type="application/json" id="menuData">' + menu_json + "</script>")
    # Page content is kept from the previous run if this run got far less than it should (e.g. the sites blocked this machine).
    if len(pages) >= 0.3 * len(jobs):
        rest_json = json.dumps(pages, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
        src = put(src, "<!--REST-DATA-START-->", "<!--REST-DATA-END-->",
                  '<script type="application/json" id="restData">' + rest_json + "</script>")
    else:
        rest_json = ""
        print(f"Only {len(pages)} of {len(jobs)} restaurant pages came back; kept the saved page content.")
    open(PAGE, "w", encoding="utf-8").write(src)
    blob = js + menu_json + rest_json

    print("\nSummary")
    print(f"  restaurants in the app's live data: {len(rest)}")
    print(f"  linked to their exact Disney page:  {sum(1 for r in rest.values() if r['p'])}")
    print(f"  restaurant pages with photos/facts: {len(pages)} ({sum(1 for v in pages.values() if v.get('img'))} with photos, {sum(1 for v in pages.values() if v.get('tp', {}).get('menu'))} with TouringPlans menus)")
    print(f"  menus saved:                        {len(packed)}")
    print(f"  data size in page:                  {len(blob)/1024:.0f} KB")
    if unmatched:
        print("  not on Disney's dining list (these fall back to the park's dining page):")
        for r in sorted(unmatched, key=lambda r: r["n"]):
            print(f"    - {r['n']} (Disney ID {r['f'] or '?'})")
    if bad_disney:
        print("  Disney links that did not load:", ", ".join(bad_disney))
    print("  TouringPlans links that did not load:", ", ".join(bad_tp) if bad_tp else "none")


if __name__ == "__main__":
    main()

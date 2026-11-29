#!/usr/bin/env python3
"""Build Magic Companion from its source files.

The app is written as plain files and assembled here (Python standard library only, no npm, no bundler):

  src/index.html    the page shell; <!--@build:css--> and <!--@build:js--> mark where the styles and scripts go
  src/css/*.css     styles, joined in file-name order inside the page's <style> block
  src/js/*.js       plain browser scripts (no modules) joined in file-name order inside one <script> block,
                    so they all share one global scope exactly as if they were one file
  src/sw.js         the notification service worker, published next to the page
  data/*.json       data written by tools/dining_refresh.py:
                      menus.json        -> <script type="application/json" id="menuData"> (MENU-DATA markers)
                      restaurants.json  -> <script type="application/json" id="restData"> (REST-DATA markers)
                      rides.json        -> const RIDES  (RIDE-DATA markers in src/js)
                      dining.json       -> const DINING (DINING-DATA markers in src/js)
                    and by the prediction pipeline (tools/pipeline/*.mjs), inlined in both builds:
                      crowd_priors.json -> const CROWD_PRIORS  (crowd model coefficients, levels, accuracy table)
                      events.json       -> const EVENTS        (dated events: school breaks, parties, holidays; slimmed)
                      climo.json        -> const CLIMO         (Orlando weather climatology)
                      ride_curves.json  -> const RIDE_CURVES   (per-ride hourly median waits, derived only)
                      forecast.json     -> const FORECAST      (nightly 70-day crowd forecast; optional)
                      lands.json        -> const LANDS         (ride -> land from Queue-Times; optional)
                    and by tools/build_park_maps.py (OpenStreetMap, ODbL; see data/maps/README.txt):
                      maps/park_<k>.json -> const MAP_FILES (MAP-FILES markers in src/js/84-park-map.js)
                         single file: each park gzipped + base64 inline (the app unpacks it with DecompressionStream)
                         site:        data/maps/park_<k>.<hash>.json, fetched only when the map opens

Usage
  python3 tools/build.py --single MagicCompanion.html   one self-contained file, all data inline (works from file://)
  python3 tools/build.py --site dist                     the published site: dist/index.html + hashed data files + sw.js
Both options can be given in one run.

The site build moves the two big blocks (menus, restaurant pages) into dist/data/<name>.<hash>.json and leaves an empty
<script ... data-src="data/<name>.<hash>.json"> tag; the app fetches them only when a restaurant is opened.
The hash is of the file contents, so the files can be cached for a year and a refresh is never stale.
"""
import base64, glob, gzip, hashlib, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# data file -> how it is put into the page
BLOCKS = (("menuData", "menus", "menus.json", "<!--MENU-DATA-START-->", "<!--MENU-DATA-END-->"),
          ("restData", "rest", "restaurants.json", "<!--REST-DATA-START-->", "<!--REST-DATA-END-->"))
CONSTS = (("RIDES", "rides.json", "/*RIDE-DATA-START*/", "/*RIDE-DATA-END*/"),
          ("DINING", "dining.json", "/*DINING-DATA-START*/", "/*DINING-DATA-END*/"),
          # prediction engine (src/js/03-baked-data.js); small enough to stay inline in both builds
          ("CROWD_PRIORS", "crowd_priors.json", "/*CROWD-PRIORS-START*/", "/*CROWD-PRIORS-END*/"),
          ("EVENTS", "events.json", "/*EVENTS-START*/", "/*EVENTS-END*/"),
          ("CLIMO", "climo.json", "/*CLIMO-START*/", "/*CLIMO-END*/"),
          ("RIDE_CURVES", "ride_curves.json", "/*RIDE-CURVES-START*/", "/*RIDE-CURVES-END*/"),
          # written nightly by tools/pipeline/nightly.mjs; optional (null when absent: the app computes the forecast itself)
          ("FORECAST", "forecast.json", "/*FORECAST-START*/", "/*FORECAST-END*/"),
          ("LANDS", "lands.json", "/*LANDS-START*/", "/*LANDS-END*/"))
OPTIONAL = {"forecast.json", "lands.json"}

MAP_PARKS = ("mk", "ep", "hs", "ak")
MAP_MARKERS = ("/*MAP-FILES-START*/", "/*MAP-FILES-END*/")

# Fields of data/events.json the app uses (the file keeps the research notes and every source for the pipeline).
EVENT_FIELDS = ("start", "end", "type", "name", "parks", "effect", "strength", "source")


def slim(const, obj):
    """Trim a data file to what the page needs before it is inlined."""
    if const == "EVENTS":
        return [{k: e[k] for k in EVENT_FIELDS if k in e} for e in obj]
    if const == "CLIMO":
        return {k: v for k, v in obj.items() if k != "_about"}
    if const == "FORECAST" and obj:
        # the page needs the log value, Queue-Times weight, source, accuracy key and reasons; level/value are recomputed
        return {"issued": obj.get("issued"), "model": obj.get("model"),
                "days": {d: {p: {k: e[k] for k in ("lv", "lo", "q", "src", "acc", "r") if k in e} for p, e in parks.items()}
                         for d, parks in obj.get("days", {}).items()}}
    if const == "LANDS" and obj:
        return {"parks": obj.get("parks", {})}
    return obj


def dumps(obj):
    """Compact JSON, the form used both in data/*.json and inside the page."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def html_safe(text):
    """JSON placed inside a <script> element must never contain "</" (it would end the element)."""
    return text.replace("</", "<\\/")


def read_json(name, root=ROOT):
    with open(os.path.join(root, "data", name), encoding="utf-8") as f:
        return json.load(f)


def write_json(name, obj, root=ROOT):
    path = os.path.join(root, "data", name)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(dumps(obj) + "\n")
    os.replace(tmp, path)


def read_parts(root, sub, ext):
    files = sorted(glob.glob(os.path.join(root, "src", sub, "*" + ext)))
    if not files:
        sys.exit(f"No {ext} files in src/{sub}")
    out = []
    for p in files:
        with open(p, encoding="utf-8") as f:
            text = f.read()
        if text and not text.endswith("\n"):
            text += "\n"
        out.append(text)
    return "".join(out)


def read_js(root=ROOT):
    """All app scripts joined in order (also used by dining_refresh.py to read the TouringPlans table)."""
    return read_parts(root, "js", ".js")


def put(text, start, end, inner):
    """Replace what sits between two markers (each must appear exactly once)."""
    if text.count(start) != 1 or text.count(end) != 1:
        sys.exit(f"Marker {start} / {end} must appear exactly once.")
    a, b = text.index(start) + len(start), text.index(end)
    if b < a:
        sys.exit(f"Marker {end} comes before {start}.")
    return text[:a] + inner + text[b:]


def fill_marker_line(page, marker, content):
    line = marker + "\n"
    if page.count(line) != 1:
        sys.exit(f"{marker} must appear exactly once in src/index.html, on a line of its own.")
    return page.replace(line, content)


def map_bytes(key, root=ROOT):
    """A park map file as compact JSON bytes (re-serialised so the published copy has no stray whitespace)."""
    with open(os.path.join(root, "data", "maps", f"park_{key}.json"), encoding="utf-8") as f:
        return dumps(json.load(f)).encode("utf-8")


def map_files_inline(root=ROOT):
    """Single-file build: every park map gzipped (deterministic: mtime 0) and base64-encoded."""
    return {k: {"gz": base64.b64encode(gzip.compress(map_bytes(k, root), 9, mtime=0)).decode("ascii")} for k in MAP_PARKS}


def map_files_site(out_dir, root=ROOT, log=print):
    """Site build: data/maps/park_<k>.<hash>.json next to the page (plus the ODbL README); returns {key: relative path}."""
    os.makedirs(os.path.join(out_dir, "data", "maps"), exist_ok=True)
    names = {}
    for k in MAP_PARKS:
        body = map_bytes(k, root)
        rel = f"data/maps/park_{k}.{hashlib.sha256(body).hexdigest()[:10]}.json"
        with open(os.path.join(out_dir, rel), "wb") as f:
            f.write(body)
        names[k] = rel
        log(f"  {rel}: {len(body) / 1024:.0f} KB ({len(gzip.compress(body, 6)) / 1024:.0f} KB gzipped)")
    readme = os.path.join(root, "data", "maps", "README.txt")
    if os.path.exists(readme):
        shutil.copy(readme, os.path.join(out_dir, "data", "maps", "README.txt"))
    return names


def assemble(root=ROOT, maps=None):
    """The single-file app: shell + styles + scripts + all data inline.
    maps: the MAP_FILES value (None = park maps embedded inline, as the single file needs)."""
    with open(os.path.join(root, "src", "index.html"), encoding="utf-8") as f:
        page = f.read()
    js = read_js(root)
    for const, fname, start, end in CONSTS:
        if fname in OPTIONAL and not os.path.exists(os.path.join(root, "data", fname)):
            js = put(js, start, end, f"const {const} = null;")
            continue
        js = put(js, start, end, f"const {const} = " + html_safe(dumps(slim(const, read_json(fname, root)))) + ";")
    js = put(js, MAP_MARKERS[0], MAP_MARKERS[1], html_safe(dumps(maps if maps is not None else map_files_inline(root))))
    if "</script" in js.lower():
        sys.exit("A script contains </script, which would end the page's <script> block early.")
    page = fill_marker_line(page, "<!--@build:css-->", read_parts(root, "css", ".css"))
    page = fill_marker_line(page, "<!--@build:js-->", js)
    for block_id, _, fname, start, end in BLOCKS:
        page = put(page, start, end, f'<script type="application/json" id="{block_id}">'
                   + html_safe(dumps(read_json(fname, root))) + "</script>")
    return page


def split_page(page, out_dir, sw_path=None, log=print):
    """Publish a single-file page as a site: the big JSON blocks go to hashed files next to it (formerly split_data.py)."""
    os.makedirs(os.path.join(out_dir, "data"), exist_ok=True)
    for block_id, name, *_ in BLOCKS:
        m = re.search(r'<script type="application/json" id="' + block_id + r'"[^>]*>(.*?)</script>', page, re.S)
        if not m:
            sys.exit(f"{block_id} block not found")
        body = m.group(1).replace("<\\/", "</")          # undo the HTML-safe escaping; plain JSON again
        digest = hashlib.sha256(body.encode("utf-8")).hexdigest()[:10]
        rel = f"data/{name}.{digest}.json"
        with open(os.path.join(out_dir, rel), "w", encoding="utf-8") as f:
            f.write(body)
        tag = f'<script type="application/json" id="{block_id}" data-src="{rel}"></script>'
        page = page[:m.start()] + tag + page[m.end():]
        log(f"  {rel}: {len(body) / 1024:.0f} KB")
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    # the notification helper ("ride is back up" alerts on Android) is published next to the page
    if sw_path and os.path.exists(sw_path):
        shutil.copy(sw_path, os.path.join(out_dir, "sw.js"))
        log("  sw.js copied")
    log(f"  index.html: {len(page) / 1024:.0f} KB")
    return page


SITE_FILES = {"index.html", "sw.js", "data"}   # everything split_page writes; a folder holding anything else is not ours


def clean_dir(out_dir, root=ROOT):
    """Empty the site folder first so old hashed data files don't pile up.
    Only a folder that holds nothing but a previous site build (index.html, sw.js, data/*.json) is removed."""
    out = os.path.realpath(out_dir)
    if not os.path.exists(out):
        return
    rootr = os.path.realpath(root)
    for keep in ("src", "data", "tools", ".git"):
        k = os.path.join(rootr, keep)
        if out == k or k.startswith(out.rstrip(os.sep) + os.sep) or out.startswith(k + os.sep):
            sys.exit(f"Refusing to use {out_dir} as the site folder: it is or holds the repository's {keep}/.")
    if not os.path.isdir(out):
        sys.exit(f"{out_dir} is not a folder.")
    names = set(os.listdir(out))
    data_dir = os.path.join(out, "data")
    stray = names - SITE_FILES
    if os.path.isdir(data_dir):
        stray |= {"data/" + n for n in os.listdir(data_dir) if not n.endswith(".json") and n != "maps"}
        maps_dir = os.path.join(data_dir, "maps")
        if os.path.isdir(maps_dir):
            stray |= {"data/maps/" + n for n in os.listdir(maps_dir) if not (n.endswith(".json") or n == "README.txt")}
    if stray:
        sys.exit(f"Refusing to empty {out_dir}: it holds files a site build doesn't write ({', '.join(sorted(stray)[:5])}).")
    shutil.rmtree(out)


def main(argv):
    single = site = None
    args = list(argv)
    while args:
        a = args.pop(0)
        if a == "--single" and args:
            single = args.pop(0)
        elif a == "--site" and args:
            site = args.pop(0)
        else:
            sys.exit(__doc__)
    if not single and not site:
        sys.exit(__doc__)
    if single:
        page = assemble()
        with open(single, "w", encoding="utf-8") as f:
            f.write(page)
        print(f"Single file: {single} ({len(page) / 1024:.0f} KB)")
    if site:
        clean_dir(site)
        print(f"Site: {site}/")
        maps = map_files_site(site)
        split_page(assemble(maps=maps), site, os.path.join(ROOT, "src", "sw.js"))


if __name__ == "__main__":
    main(sys.argv[1:])

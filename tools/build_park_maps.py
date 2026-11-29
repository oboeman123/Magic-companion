#!/usr/bin/env python3
"""
build_park_maps.py - build-time, stdlib-only builder of the compact per-park map files used by MC.map (Magic Companion v2).

For each Walt Disney World park it downloads OpenStreetMap data (Overpass API) and the ThemeParks.wiki entity list,
then writes ONE compact JSON per park to data/maps/park_<mk|ep|hs|ak>.json:

  nodes  : routable junctions, quantized to 1e-5 deg (about 1.1 m) relative to an origin "o"
  edges  : [a, b, flags, polyline deltas]   flags: 1 steps, 2 open-plaza crossing, 4 covered/indoor
  xfer   : [[a, b, minutes, label]]          ride-a-vehicle links (Animal Kingdom's Wildlife Express Train)
  lands  : land polygons + label points (+ anchors that split a polygon into neighbourhoods/pavilions)
  poi    : restrooms (+flags 1 changing table, 2 wheelchair, 4 unisex/companion), water, first aid, AED, baby care,
           lockers, ATM, stroller/wheelchair rental, guest relations, package pickup, smoking, stroller parking,
           security/bag check (entrance proxy), transport (bus/monorail/boat/Skyliner/train)
  ents   : ThemeParks.wiki entity id -> n name, t type (A/S/R), g snapped junction, d snap metres, ga step-free junction,
           l land index, o/m OSM match, in venue, f footprint polygon, p pin point (OSM-derived; absent -> use node g)
  bg     : drawing layers (water, buildings, green) so the map renders with no tile server (offline / Leaflet fallback)
  outline: park boundary

Usage (from the repo root; downloads are cached for --max-age-h hours, so re-runs take seconds):
  python3 -I tools/build_park_maps.py [--out data/maps] [--cache .cache/park_maps] [--parks mk,ep,hs,ak] [--no-bg]

Licence: (c) OpenStreetMap contributors, ODbL 1.0. The output files are a Derivative Database of OSM: they carry
"attribution"/"license" fields and a README.txt is written next to them. Entity ids/names come from ThemeParks.wiki
(no raw live data or ThemeParks.wiki coordinates are written: pin points are OSM-derived or snapped OSM junctions).
Overpass etiquette: 1 outline query + 1 query per park, sequential, cached; run weekly/nightly in CI, never from the app.
"""
import argparse, collections, datetime, gzip, heapq, itertools, json, math, os, re, sys, time
import unicodedata, difflib, urllib.parse, urllib.request

UA = "MagicCompanionMapBuilder/1.0 (build-time script; low volume)"
MIRRORS = ["https://overpass-api.de/api/interpreter",
           "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
           "https://overpass.private.coffee/api/interpreter"]
TPW = "https://api.themeparks.wiki/v1/entity/{}/children"
Q = 1e-5
PARKS = {  # key: (name, OSM park way id, ThemeParks.wiki park id, app box [S,W,N,E])
    "mk": ("Magic Kingdom", 297428432, "75ea578a-adc8-4116-a54d-dccb60765ef9", [28.4153, -81.5864, 28.4226, -81.5767]),
    "ep": ("EPCOT", 805298160, "47f90d2c-e191-4239-a466-5892ef59a88b", [28.3661, -81.5549, 28.3768, -81.5449]),
    "hs": ("Hollywood Studios", 806728401, "288747d1-8b4f-4a64-867e-ea7c9b27bad8", [28.3527, -81.5641, 28.3624, -81.5569]),
    "ak": ("Animal Kingdom", 297441457, "1c84a229-8862-4648-9c71-378ddd2c7693", [28.3536, -81.5939, 28.3665, -81.5861]),
}
# Hand-maintained corrections. OSM itself can (and should) be fixed upstream; these keep the app right meanwhile.
LAND_RENAME = {"Commissionary Lane": "Commissary Lane", "Grand Avenure": "Grand Avenue",
               "Closed for construction": "Construction area (former DinoLand U.S.A.)"}
# EPCOT: OSM still has one "Future World" polygon; split it by nearest anchor (ThemeParks.wiki positions).
LAND_ANCHORS = {"ep": {"Future World": [
    ("Spaceship Earth", "World Celebration"), ("CommuniCore Hall", "World Celebration"),
    ("Journey Into Imagination", "World Celebration"), ("Disney and Pixar Short Film", "World Celebration"),
    ("Test Track", "World Discovery"), ("Mission: SPACE", "World Discovery"), ("Guardians of the Galaxy", "World Discovery"),
    ("Living with the Land", "World Nature"), ("Awesome Planet", "World Nature"), ("The Seas with Nemo", "World Nature"),
    ("Turtle Talk", "World Nature"), ("Journey of Water", "World Nature")],
    "World Showcase": "PAVILIONS"}}   # PAVILIONS: use OSM "<Country> Pavilion" points as anchors
LAND_NEW_NAME = {"ep": {"Future World": "World Celebration / Discovery / Nature"}}
ALIASES = {"soarin across america": "Soarin' Around The World"}      # TPW (current) -> OSM (older name)
TRANSFERS = {"ak": [("Harambe Station", "Conservation Station", 12, "Wildlife Express Train")]}  # minutes: ride + load, rough
WALK = {"footway", "path", "pedestrian", "steps", "living_street", "corridor", "elevator", "service", "track", "unclassified"}

# ----------------------------------------------------------------------------- fetching
def http(url, data=None, timeout=200):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        b = r.read()
        return gzip.decompress(b) if r.headers.get("Content-Encoding") == "gzip" else b

def cached(cache, name, max_age_h, fetch):
    p = os.path.join(cache, name + ".json.gz")
    if os.path.exists(p) and time.time() - os.path.getmtime(p) < max_age_h * 3600:
        return json.loads(gzip.open(p).read())
    b = fetch(); d = json.loads(b)
    with gzip.open(p, "wb") as f: f.write(b)
    return d

def overpass(query):
    last = None
    for attempt in range(2):
        for m in MIRRORS:
            try:
                b = http(m, urllib.parse.urlencode({"data": query}).encode())
                if b.lstrip()[:1] == b"{" and b'"elements"' in b[:2000]:
                    return b
                last = f"{m}: non-JSON reply"
            except Exception as e:
                last = f"{m}: {e}"
            print("  overpass retry ->", last, file=sys.stderr); time.sleep(5 + 20 * attempt)
    raise SystemExit("Overpass failed: " + str(last))

def park_query(b):
    s, w, n, e = b
    return f"""[out:json][timeout:180][bbox:{s},{w},{n},{e}];
(
  way[highway]; way[place]; way[building]; way[natural]; way[water]; way[landuse]; way[leisure];
  way[amenity]; way[tourism]; way[attraction]; way[railway]; way[name]; way[man_made]; way["area:highway"];
  node[amenity]; node[tourism]; node[attraction]; node[emergency]; node[healthcare]; node[railway];
  node[public_transport]; node[highway=bus_stop]; node[entrance]; node[aerialway]; node[name]; node[shop];
  rel[type=multipolygon];
);
out body;
>;
out skel qt;"""

# ----------------------------------------------------------------------------- geometry
def dist(a, b):
    r = math.pi / 180; dla = (b[0] - a[0]) * r; dlo = (b[1] - a[1]) * r
    h = math.sin(dla / 2) ** 2 + math.cos(a[0] * r) * math.cos(b[0] * r) * math.sin(dlo / 2) ** 2
    return 12742000 * math.asin(math.sqrt(h))

KX, KY = 111320 * math.cos(math.radians(28.39)), 110574   # metres per degree near WDW
def fdist(a, b): return math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX)

def pip(pt, poly):
    y, x = pt; inside = False; n = len(poly)
    for i in range(n):
        y1, x1 = poly[i]; y2, x2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1): inside = not inside
    return inside

def in_area(pt, area):  # area = (outer rings, inner rings)
    return any(pip(pt, r) for r in area[0]) and not any(pip(pt, r) for r in area[1])

def area_m2(r):
    return abs(sum((r[i][1] * KX) * (r[(i + 1) % len(r)][0] * KY) - (r[(i + 1) % len(r)][1] * KX) * (r[i][0] * KY) for i in range(len(r)))) / 2

def centroid(pts): return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))

def label_point(r):
    c = centroid(r)
    if pip(c, r): return c
    lo, hi = min(p[0] for p in r), max(p[0] for p in r); best = (0, c)
    for i in range(1, 12):                      # widest interior span on 11 scanlines
        y = lo + (hi - lo) * i / 12; xs = []
        for j in range(len(r)):
            (y1, x1), (y2, x2) = r[j], r[(j + 1) % len(r)]
            if (y1 > y) != (y2 > y): xs.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
        xs.sort()
        for a, b in zip(xs[::2], xs[1::2]):
            if b - a > best[0]: best = (b - a, (y, (a + b) / 2))
    return best[1]

def simplify(pts, tol):            # Douglas-Peucker in metres, iterative
    if len(pts) < 3: return list(pts)
    keep = [False] * len(pts); keep[0] = keep[-1] = True; stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop(); a, b = pts[i], pts[j]
        ax, ay, bx, by = a[1] * KX, a[0] * KY, b[1] * KX, b[0] * KY; dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
        best, bi = -1, -1
        for k in range(i + 1, j):
            px, py = pts[k][1] * KX, pts[k][0] * KY
            t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
            d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > best: best, bi = d, k
        if best > tol: keep[bi] = True; stack += [(i, bi), (bi, j)]
    return [p for p, k in zip(pts, keep) if k]

def join_rings(seqs):
    """Assemble member ways (lists of node ids) into closed rings."""
    seqs = [list(s) for s in seqs if len(s) > 1]; rings = []
    while seqs:
        cur = seqs.pop(0)
        while cur[0] != cur[-1]:
            for i, s in enumerate(seqs):
                if s[0] == cur[-1]: cur += s[1:]
                elif s[-1] == cur[-1]: cur += s[::-1][1:]
                elif s[-1] == cur[0]: cur = s[:-1] + cur
                elif s[0] == cur[0]: cur = s[::-1][:-1] + cur
                else: continue
                seqs.pop(i); break
            else: break
        if cur[0] == cur[-1] and len(cur) > 3: rings.append(cur)
    return rings

# ----------------------------------------------------------------------------- OSM model
class OSM:
    def __init__(self, d):
        self.nodes, self.ways, self.rels = {}, {}, {}
        for e in d["elements"]:
            store = {"node": self.nodes, "way": self.ways, "relation": self.rels}[e["type"]]
            if e["id"] in store and not e.get("tags"): continue        # keep the tagged copy
            store[e["id"]] = e
        self.base = d.get("osm3s", {}).get("timestamp_osm_base")
    def pt(self, n): e = self.nodes.get(n); return (e["lat"], e["lon"]) if e else None
    def coords(self, ids): return [self.pt(n) for n in ids if n in self.nodes]
    def areas(self):
        """Yield (element, tags, outer rings [node ids], inner rings) for closed ways and multipolygons."""
        for w in self.ways.values():
            t = w.get("tags") or {}
            if t and len(w["nodes"]) > 3 and w["nodes"][0] == w["nodes"][-1]: yield w, t, [w["nodes"]], []
        for r in self.rels.values():
            t = r.get("tags") or {}
            if t.get("type") != "multipolygon": continue
            outer = [self.ways[m["ref"]]["nodes"] for m in r.get("members", []) if m["type"] == "way" and m.get("role") in ("outer", "") and m["ref"] in self.ways]
            inner = [self.ways[m["ref"]]["nodes"] for m in r.get("members", []) if m["type"] == "way" and m.get("role") == "inner" and m["ref"] in self.ways]
            o = join_rings(outer)
            if o: yield r, t, o, join_rings(inner)
    def elem_pt(self, e):
        if e["type"] == "node": return (e["lat"], e["lon"])
        if e["type"] == "way":
            c = self.coords(e["nodes"]); return centroid(c) if c else None
        for m in e.get("members", []):
            if m["type"] == "way" and m["ref"] in self.ways:
                c = self.coords(self.ways[m["ref"]]["nodes"]); return centroid(c) if c else None
        return None

def ref(e): return e["type"][0] + str(e["id"])

# ----------------------------------------------------------------------------- walking graph
def walkable(t):
    h = t.get("highway")
    if h not in WALK: return False
    a, f = t.get("access"), t.get("foot")
    if f in ("yes", "designated", "permissive"): return True
    if a in ("private", "no") or f in ("no", "private"): return False
    if h in ("service", "track", "unclassified"): return False       # untagged service roads in parks are backstage
    return True

def covered(t): return t.get("covered") == "yes" or t.get("tunnel") in ("yes", "building_passage") or t.get("indoor") == "yes" or t.get("highway") == "corridor"

def build_graph(osm, box, park_area):
    adj = collections.defaultdict(dict)
    def add(a, b, d, fl):
        if b not in adj[a] or adj[a][b][0] > d: adj[a][b] = adj[b][a] = (d, fl)
    lines, areas = [], []
    for w in osm.ways.values():
        t = w.get("tags") or {}
        if walkable(t):
            ns = [n for n in w["nodes"] if n in osm.nodes]
            if len(ns) > 1: lines.append((ns, t))
            if t.get("area") == "yes" and ns[0] == ns[-1]: areas.append(([ns], [], t))
    for e, t, outer, inner in osm.areas():
        if e["type"] == "relation" and walkable(t):
            for r in outer: lines.append((r, t))
            areas.append((outer, inner, t))
    for ns, t in lines:
        fl = (1 if t.get("highway") == "steps" else 0) | (4 if covered(t) else 0)
        for a, b in zip(ns, ns[1:]): add(a, b, dist(osm.pt(a), osm.pt(b)), fl)
    deg = collections.Counter()
    for ns, _ in lines:
        for n in set(ns): deg[n] += 1
    plaza = 0
    for outer, inner, t in areas:               # straight-line links across open plazas between path "portals"
        rings = [osm.coords(r) for r in outer]; holes = [osm.coords(r) for r in inner]
        portals = [n for r in outer for n in set(r) if deg[n] > 1 and n in osm.nodes]
        for a, b in itertools.combinations(portals, 2):
            pa, pb = osm.pt(a), osm.pt(b); ok = True
            for i in range(1, 6):
                p = (pa[0] + (pb[0] - pa[0]) * i / 6, pa[1] + (pb[1] - pa[1]) * i / 6)
                if not any(pip(p, r) for r in rings) or any(pip(p, h) for h in holes): ok = False; break
            if ok: add(a, b, dist(pa, pb), 2 | (4 if covered(t) else 0)); plaza += 1
    inbox = lambda n: box[0] <= osm.nodes[n]["lat"] <= box[2] and box[1] <= osm.nodes[n]["lon"] <= box[3]
    g = {u: {v: e for v, e in adj[u].items() if inbox(v)} for u in adj if inbox(u)}
    return g, plaza

def components(g, skip_flag=0):
    seen, comps = {}, []
    for s in g:
        if s in seen: continue
        seen[s] = len(comps); st = [s]; mem = [s]
        while st:
            u = st.pop()
            for v, (_, fl) in g[u].items():
                if fl & skip_flag or v in seen: continue
                seen[v] = len(comps); st.append(v); mem.append(v)
        comps.append(mem)
    order = sorted(range(len(comps)), key=lambda i: -len(comps[i]))
    return [comps[i] for i in order]

def bounded(g, s, t, limit, skip):
    D = {s: 0}; pq = [(0, s)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == t: return d
        if d > D[u]: continue
        for v, (w, _) in g[u].items():
            if (u, v) == skip or (v, u) == skip: continue
            nd = d + w
            if nd <= limit and nd < D.get(v, 1e18): D[v] = nd; heapq.heappush(pq, (nd, v))
    return None

def nearest(osm, cand, p):
    best, bd = None, 1e18
    for n in cand:
        e = osm.nodes[n]; d = (e["lat"] - p[0]) ** 2 * KY * KY + (e["lon"] - p[1]) ** 2 * KX * KX
        if d < bd: best, bd = n, d
    return best, math.sqrt(bd)

# ----------------------------------------------------------------------------- name matching
STOP = {"the", "a", "an", "of", "at", "in", "and", "s", "disney", "disneys", "starring", "featuring", "presents", "ride", "attraction", "with"}
def norm(s):
    s = unicodedata.normalize("NFKD", s.replace("’", "'")).encode("ascii", "ignore").decode().lower().replace("&", " and ").replace("'", "")
    return " ".join(w for w in re.sub(r"[^a-z0-9 ]+", " ", s).split() if w not in STOP)
def score(a, b):
    na, nb = norm(a), norm(b)
    if not na or not nb: return 0.0
    ta, tb = set(na.split()), set(nb.split())
    return max(difflib.SequenceMatcher(None, na, nb).ratio(), 0.9 * len(ta & tb) / max(1, min(len(ta), len(tb))) if min(len(ta), len(tb)) > 1 else 0,
               0.95 if (na.startswith(nb) or nb.startswith(na)) and min(len(na), len(nb)) >= 6 else 0)

# ----------------------------------------------------------------------------- per-park build
def build_park(k, osm, park, box, tpw, with_bg=True):
    name, wid, pid, appbox = PARKS[k]
    inpark = lambda p: pip(p, park)
    g, plaza_all = build_graph(osm, box, park)
    # areas OSM marks as closed / under construction: keep routes out of them
    closed = [max((osm.coords(x) for x in outer), key=len) for e, t, outer, inner in osm.areas() if t.get("place") and re.search(r"closed|construction", t.get("name", ""), re.I)]
    drop = {n for n in g if any(pip(osm.pt(n), r) for r in closed)}
    g = {u: {v: e for v, e in nb.items() if v not in drop} for u, nb in g.items() if u not in drop}
    comps = components(g)
    keep = set(comps[0]); xfer_raw = []
    stations = {e["tags"]["name"]: (e["lat"], e["lon"]) for e in osm.nodes.values() if (e.get("tags") or {}).get("railway") == "station" and "name" in e["tags"]}
    for a, b, mins, label in TRANSFERS.get(k, []):
        if a in stations and b in stations:
            na, _ = nearest(osm, list(g), stations[a]); nb, _ = nearest(osm, list(g), stations[b])
            for c in comps:
                if na in c or nb in c: keep |= set(c)
            xfer_raw.append((na, nb, mins, label))
    g = {u: {v: e for v, e in g[u].items() if v in keep} for u in keep}
    # prune plaza links that an existing path already covers within 3%
    pl = sorted({(min(u, v), max(u, v)): e[0] for u in g for v, e in g[u].items() if e[1] & 2}.items(), key=lambda x: -x[1])
    pruned = 0
    for (u, v), w in pl:
        if bounded(g, u, v, w * 1.03, (u, v)) is not None: del g[u][v]; del g[v][u]; pruned += 1
    # entities (ThemeParks.wiki) -> snap nodes (forced to be junctions so routes start exactly there)
    ents_in = [e for e in tpw if (e.get("location") or {}).get("latitude") and e.get("entityType") in ("ATTRACTION", "SHOW", "RESTAURANT")]
    ents_in = [e for e in ents_in if inpark((e["location"]["latitude"], e["location"]["longitude"]))]
    allnodes = list(g)
    sf = components(g, skip_flag=1)        # step-free: the biggest component without steps
    sfset = set(sf[0]) if sf else set()
    for a_, b_, *_ in xfer_raw:                                    # the train counts as step-free
        for c in sf:
            if (a_ in sfset and b_ in c) or (b_ in sfset and a_ in c): sfset |= set(c)
    sfcand = [n for n in allnodes if n in sfset]
    snaps = {}
    for e in ents_in:
        p = (e["location"]["latitude"], e["location"]["longitude"])
        n, d = nearest(osm, allnodes, p)
        n2, d2 = (n, d) if n in sfset else nearest(osm, sfcand, p)
        snaps[e["id"]] = (n, d, n2, d2)
    forced = {x for s in snaps.values() for x in (s[0], s[2])} | {x for t in xfer_raw for x in t[:2]}
    # contract degree-2 chains with identical flags into polylines
    def is_j(n):
        if n in forced or len(g[n]) != 2: return True
        a, b = g[n].values(); return a[1] != b[1]
    J = {n for n in g if is_j(n)}
    seen, chains = set(), []
    for s in J:
        for v in g[s]:
            if (s, v) in seen: continue
            ch = [s, v]; fl = g[s][v][1]; seen |= {(s, v), (v, s)}
            while ch[-1] not in J:
                cur, prev = ch[-1], ch[-2]; nxt = next(x for x in g[cur] if x != prev)
                seen |= {(cur, nxt), (nxt, cur)}; ch.append(nxt)
            chains.append((ch, fl))
    jl = sorted(J); idx = {n: i for i, n in enumerate(jl)}
    o = [math.floor(box[0] * 1000) / 1000, math.floor(box[1] * 1000) / 1000]
    qz = lambda p: [round((p[0] - o[0]) / Q), round((p[1] - o[1]) / Q)]
    def ring_enc(pts):  # first point relative to origin, then deltas
        out, prev = [], [0, 0]
        for p in pts:
            q = qz(p); out += [q[0] - prev[0], q[1] - prev[1]]; prev = q
        return out
    N = [c for n in jl for c in qz(osm.pt(n))]
    E = []
    for ch, fl in chains:
        pts = [osm.pt(n) for n in ch]; mid = simplify(pts, 1.0)[1:-1]
        prev = qz(pts[0]); flat = []
        for p in mid:
            q = qz(p); flat += [q[0] - prev[0], q[1] - prev[1]]; prev = q
        E.append([idx[ch[0]], idx[ch[-1]], fl] + ([flat] if flat else []))
    XF = [[idx[a], idx[b], m, lab] for a, b, m, lab in xfer_raw]
    # ---- lands
    lands, land_polys = [], []
    for e, t, outer, inner in osm.areas():
        if t.get("place") not in ("locality", "island", "neighbourhood", "quarter") or "name" not in t: continue
        r = max((osm.coords(x) for x in outer), key=len)
        if len(r) < 4 or not inpark(centroid(r)) or area_m2(r) < 1000: continue
        lb = (min(x[0] for x in r), min(x[1] for x in r), max(x[0] for x in r), max(x[1] for x in r))
        hits = sum(1 for e2 in ents_in if pip((e2["location"]["latitude"], e2["location"]["longitude"]), r))
        hits += sum(1 for n in jl[::3] if lb[0] <= osm.nodes[n]["lat"] <= lb[2] and lb[1] <= osm.nodes[n]["lon"] <= lb[3] and pip(osm.pt(n), r))
        is_closed = bool(re.search(r"closed|construction", t["name"], re.I))
        if hits < 2 and not is_closed: continue                    # e.g. decorative lagoon islands
        nm = LAND_RENAME.get(t["name"], t["name"])
        L = {"n": LAND_NEW_NAME.get(k, {}).get(t["name"], nm), "osm": ref(e), "r": ring_enc(simplify(r, 2.0)), "c": qz(label_point(r)), "_raw": t["name"], "_A": area_m2(r), "_p": t["place"]}
        if is_closed: L["x"] = 1                                   # closed: draw hatched, no routing inside
        lands.append(L); land_polys.append(r)
    # drop islands nested in a bigger land (EPCOT "France Island" inside World Showcase); keep nested sub-lands
    # (Storybook Circus inside Fantasyland) and order smallest first, so the first polygon that contains you wins
    keep_i = [i for i, r in enumerate(land_polys) if not (lands[i]["_p"] == "island" and any(j != i and lands[j]["_A"] > lands[i]["_A"] and pip(label_point(r), land_polys[j]) for j in range(len(land_polys))))]
    keep_i.sort(key=lambda i: lands[i]["_A"])
    lands = [lands[i] for i in keep_i]; land_polys = [land_polys[i] for i in keep_i]
    tpw_pts = {e["name"]: (e["location"]["latitude"], e["location"]["longitude"]) for e in tpw if (e.get("location") or {}).get("latitude")}
    for L in lands:
        rule = LAND_ANCHORS.get(k, {}).get(L["_raw"])
        if rule == "PAVILIONS":
            pav = [(osm.elem_pt(e), re.sub(r"^The | Pavilion\s*$", "", e["tags"]["name"].strip())) for e in osm.nodes.values() if re.search(r"Pavilion\s*$", (e.get("tags") or {}).get("name", "")) and "Imagination" not in e["tags"]["name"]]
            L["a"] = [qz(p) + [f"World Showcase · {nm}"] for p, nm in pav]
        elif rule:
            L["a"] = [qz(p) + [lab] for key, lab in rule for nm, p in tpw_pts.items() if norm(key) in norm(nm)][:40]
    # ---- POIs
    P = collections.defaultdict(list); seen_poi = set(); seen_transit = set()
    def put(cat, p, extra=None):
        q = qz(p); key = (cat, q[0] // 3, q[1] // 3)
        if key in seen_poi: return
        seen_poi.add(key); P[cat].append(q + ([extra] if extra not in (None, "") else []))
    for e in list(osm.nodes.values()) + list(osm.ways.values()):
        t = e.get("tags") or {}
        if not t: continue
        p = osm.elem_pt(e)
        if not p: continue
        a, nm = t.get("amenity"), t.get("name", ""); inside = inpark(p); lnm = nm.lower()
        if inside:
            if a == "toilets":
                put("wc", p, (1 if t.get("changing_table") == "yes" else 0) | (2 if t.get("wheelchair") in ("yes", "designated") else 0) | (4 if t.get("unisex") == "yes" else 0))
            elif a == "drinking_water" or t.get("drinking_water") == "yes" and a in (None, "fountain"): put("water", p)
            elif "baby care" in lnm: put("baby", p, nm)
            elif a in ("clinic", "first_aid") or t.get("healthcare") in ("clinic", "first_aid") or "first aid" in lnm: put("aid", p, nm or "First Aid")
            elif t.get("emergency") == "defibrillator": put("aed", p)
            elif a in ("parcel_locker", "locker", "luggage_locker") or "locker" in lnm: put("lockers", p, nm)
            elif a == "atm" or t.get("atm") == "yes": put("atm", p)
            elif re.search(r"stroller|wheelchair|ecv", lnm) and "parking" not in lnm: put("rental", p, nm)
            elif a == "stroller_parking" or "stroller parking" in lnm: put("strollerpark", p)
            elif re.search(r"guest relations|guest services", lnm) or t.get("tourism") == "information" and t.get("information") == "office": put("guest", p, nm or "Information")
            elif a == "smoking_area": put("smoke", p)
            elif a == "charging_station" or "charging" in lnm: put("charge", p, nm)
            elif "package pickup" in lnm: put("package", p, nm)
        if e["type"] == "node" and t.get("entrance") == "main" and "name" in t and not inside: put("gate", p, nm)
        # transport near the park (inside the build box)
        if not inside and re.search(r"\bsecurity\b", lnm) and box[0] <= p[0] <= box[2] and box[1] <= p[1] <= box[3]: put("security", p, nm)
        if box[0] <= p[0] <= box[2] and box[1] <= p[1] <= box[3] and nm and t.get("highway") in (None, "bus_stop"):
            mode, pt_ = None, t.get("public_transport")
            is_stn = t.get("railway") in ("station", "halt") or pt_ == "station"
            if t.get("aerialway") == "station": mode = "skyliner"
            elif a == "ferry_terminal" or t.get("ferry") == "yes" or (is_stn and re.search(r"\bdock\b|launch|boat|marina", lnm)): mode = "boat"
            elif t.get("railway") in ("station", "halt") and inside: mode = "train"     # park railroads (OSM sometimes mis-tags them monorail)
            elif is_stn and (t.get("monorail") == "yes" or t.get("station") == "monorail" or "monorail" in lnm): mode = "monorail"
            elif a == "bus_station" or (is_stn and (t.get("bus") == "yes" or "bus" in lnm)): mode = "bus"
            if mode and (mode, nm) not in seen_transit: seen_transit.add((mode, nm)); put("transit", p, f"{mode}:{nm}")
    if k == "mk" and not any(x[2].startswith("bus:") for x in P["transit"]):   # MK: bus bays tagged as "Gate N" platforms
        gates = [osm.elem_pt(e) for e in osm.nodes.values() if re.match(r"Gate \d+$", (e.get("tags") or {}).get("name", "")) and (e.get("tags") or {}).get("public_transport") == "platform"]
        if gates: put("transit", centroid(gates), f"bus:Magic Kingdom bus stop ({len(gates)} bays)")
    # ---- entity matching (ThemeParks.wiki -> OSM)
    cands = []
    for e in list(osm.nodes.values()) + list(osm.ways.values()) + list(osm.rels.values()):
        t = e.get("tags") or {}
        if "name" not in t or "highway" in t or "place" in t or t.get("tourism") == "theme_park": continue
        if not any(x in t for x in ("tourism", "attraction", "amenity", "leisure", "building", "railway", "man_made", "natural", "historic", "shop")): continue
        p = osm.elem_pt(e)
        if p and inpark(p): cands.append((e, t, p))
    polys = []
    for e, t, outer, inner in osm.areas():
        r = max((osm.coords(x) for x in outer), key=len)
        if len(r) > 3 and ("building" in t or "attraction" in t or t.get("tourism") == "attraction" or t.get("amenity") in ("restaurant", "fast_food", "cafe", "theatre", "cinema")):
            polys.append((e, t, r, area_m2(r)))
    pmap = {ref(e): (r, A) for e, t, r, A in polys}
    ents, mstat = {}, collections.Counter()
    for ent in ents_in:
        p = (ent["location"]["latitude"], ent["location"]["longitude"]); nm = ent["name"]; m = None
        scored = sorted(((score(nm, t["name"]), dist(p, q), e) for e, t, q in cands), key=lambda x: -x[0])[:5]
        alias = ALIASES.get(norm(nm))
        if alias:
            hit = [x for x in scored if x[2].get("tags", {}).get("name") == alias] or [(1, dist(p, q), e) for e, t, q in cands if t["name"] == alias]
            if hit and hit[0][1] < 300: m = (hit[0][2], "a")
        if not m and " - " in nm:                                  # "Walt Disney World Railroad - Fantasyland" -> station "Fantasyland"
            suf = nm.split(" - ", 1)[1]
            st = [(score(suf, t["name"]), dist(p, q), e) for e, t, q in cands if t.get("railway") == "station"]
            st = [x for x in st if x[0] >= 0.85 and x[1] < 200]
            if st: m = (max(st, key=lambda x: x[0])[2], "n")
        if not m:
            for s, d, e in scored:
                if (s >= 0.85 and d < 300) or (s >= 0.72 and d < 150): m = (e, "n"); break
        if not m:                                                  # inside a named attraction/restaurant polygon
            inside = [(A, e) for e, t, r, A in polys if A < 40000 and "name" in t and "building" not in t and pip(p, r)]
            inside = inside or [(A, e) for e, t, r, A in polys if A < 15000 and "name" in t and pip(p, r)]
            if inside: m = (min(inside, key=lambda x: x[0])[1], "s")
        rec = {"n": nm, "t": ent["entityType"][0]}
        n, d, n2, d2 = snaps[ent["id"]]; rec["g"] = idx[n]; rec["d"] = round(d)
        if n2 != n: rec["ga"] = idx[n2]
        li = next((i for i, r in enumerate(land_polys) if pip(p, r)), -1)
        if li >= 0: rec["l"] = li
        if m and m[1] == "s":                                       # point lies inside another named feature: venue, not identity
            rec["in"] = ref(m[0]); mstat[(ent["entityType"], "venue")] += 1
        elif m:
            e, how = m; rec["o"] = ref(e); rec["m"] = how; mstat[(ent["entityType"], how)] += 1
            fp = pmap.get(ref(e))
            if not fp and e["type"] == "node":                     # a point: use the building it sits in
                bl = [(A, r) for e2, t2, r, A in polys if "building" in t2 and A < 30000 and pip(osm.elem_pt(e), r)]
                if bl: fp = min(bl, key=lambda x: x[0])[::-1]; rec["m"] += "b"
            if fp and fp[1] < 150000: rec["f"] = ring_enc(simplify(fp[0], 1.5 if fp[1] < 20000 else 3.0))
            # pin point from OSM: the matched node, else the label point of the matched outline (only if near the entity)
            pin = osm.elem_pt(e) if e["type"] == "node" else (label_point(fp[0]) if fp and fp[1] < 40000 else None)
            if pin and dist(pin, p) < 120: rec["p"] = qz(pin)
        else: mstat[(ent["entityType"], "none")] += 1
        ents[ent["id"]] = rec
    # ---- background drawing layers
    bg = {"water": [], "bldg": [], "green": []} if with_bg else None
    if with_bg:
        bx = lambda r: any(box[0] <= q[0] <= box[2] and box[1] <= q[1] <= box[3] for q in r[:: max(1, len(r) // 20)])
        for e, t, outer, inner in osm.areas():
            kind = ("water" if t.get("natural") == "water" or "water" in t or t.get("landuse") in ("basin", "reservoir") else
                    "bldg" if "building" in t and t.get("building") not in ("roof",) else
                    "green" if t.get("leisure") in ("garden", "park") or t.get("landuse") in ("grass", "forest", "meadow", "flowerbed") or t.get("natural") in ("wood", "scrub", "grassland") else None)
            if not kind: continue
            tol = 1.0 if kind == "bldg" else 2.5
            for ring in outer:
                r = osm.coords(ring)
                if len(r) < 4 or not bx(r): continue
                A = area_m2(r)
                if (kind == "bldg" and (A < 40 or not inpark(centroid(r)))) or (kind != "bldg" and A < 150): continue
                if kind == "green" and not inpark(centroid(r)): continue
                s = simplify(r, tol)
                if len(s) < 4: continue
                holes = [simplify(osm.coords(h), tol) for h in inner] if kind == "water" else []
                holes = [h for h in holes if len(h) >= 4 and area_m2(h) >= 150 and pip(h[0], r)]
                bg[kind].append([ring_enc(s)] + [ring_enc(h) for h in holes])   # feature = [outer, holes...], fill even-odd
    doc = {"v": 2, "park": name, "id": pid, "built": datetime.date.today().isoformat(), "osm_base": osm.base,
           "attribution": "© OpenStreetMap contributors", "license": "ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/); see https://www.openstreetmap.org/copyright",
           "q": Q, "o": o, "outline": ring_enc(simplify(park, 3.0)),
           "nodes": N, "edges": E, "xfer": XF, "lands": [{x: y for x, y in L.items() if not x.startswith("_")} for L in lands], "poi": dict(P), "ents": ents}
    if with_bg: doc["bg"] = bg
    stats = dict(closed_area_nodes_dropped=len(drop), components_in_box=len(comps), main_component_nodes=len(comps[0]), kept_nodes=len(g), plaza_links=plaza_all, plaza_pruned=pruned,
                 junctions=len(jl), edges=len(E), steps_edges=sum(1 for x in E if x[2] & 1), covered_edges=sum(1 for x in E if x[2] & 4),
                 path_km=round(sum(e[0] for u in g for v, e in g[u].items()) / 2000, 1),
                 park_nodes_reached_pct=round(100 * sum(1 for n in keep if inpark(osm.pt(n))) / max(1, sum(1 for c in comps for n in c if inpark(osm.pt(n)))), 1),
                 step_free_nodes_pct=round(100 * len(sfset) / max(1, len(g)), 1), lands=len(lands), poi={c: len(v) for c, v in P.items()},
                 ents=len(ents), matches={f"{a}:{b}": c for (a, b), c in sorted(mstat.items())}, footprints=sum(1 for r in ents.values() if "f" in r),
                 snap_m_median=sorted(r["d"] for r in ents.values())[len(ents) // 2] if ents else None, snap_m_max=max((r["d"] for r in ents.values()), default=None))
    return doc, stats

# ----------------------------------------------------------------------------- phone-equivalent decoder + self-test
def decode(doc):
    o, q = doc["o"], doc["q"]; N = doc["nodes"]
    pts = [(o[0] + N[i] * q, o[1] + N[i + 1] * q) for i in range(0, len(N), 2)]
    adj = [[] for _ in pts]
    for e in doc["edges"]:
        a, b, fl = e[0], e[1], e[2]; line = [pts[a]]
        if len(e) > 3:
            la, lo = round((pts[a][0] - o[0]) / q), round((pts[a][1] - o[1]) / q); f = e[3]
            for i in range(0, len(f), 2): la += f[i]; lo += f[i + 1]; line.append((o[0] + la * q, o[1] + lo * q))
        line.append(pts[b]); L = sum(dist(line[i], line[i + 1]) for i in range(len(line) - 1))
        adj[a].append((b, L, fl)); adj[b].append((a, L, fl))
    for a, b, mins, _ in doc.get("xfer", []):
        adj[a].append((b, mins * 75, 8)); adj[b].append((a, mins * 75, 8))     # minutes as metres at 75 m/min
    return pts, adj

def sssp(adj, srcs, avoid=0):
    D = {s: d for s, d in srcs}; pq = [(d, s) for s, d in srcs]; heapq.heapify(pq)
    while pq:
        d, u = heapq.heappop(pq)
        if d > D[u]: continue
        for v, w, fl in adj[u]:
            if fl & avoid: continue
            if d + w < D.get(v, 1e18): D[v] = d + w; heapq.heappush(pq, (d + w, v))
    return D

ROUTES = {"mk": [("@28.4187273,-81.5811976", "Space Mountain"), ("@28.4187273,-81.5811976", "Tiana's Bayou Adventure"), ("@28.4187273,-81.5811976", "Seven Dwarfs Mine Train"),
                 ("Space Mountain", "Tiana's Bayou Adventure"), ("TRON Lightcycle / Run", "Haunted Mansion")],
          "ep": [("Spaceship Earth", "Frozen Ever After"), ("Spaceship Earth", "Remy's Ratatouille Adventure"), ("Frozen Ever After", "Remy's Ratatouille Adventure"), ("Test Track", "Soarin' Across America")],
          "hs": [("Star Wars: Rise of the Resistance", "Slinky Dog Dash"), ("Rock 'n' Roller Coaster", "Slinky Dog Dash"), ("Tower of Terror", "Mickey & Minnie's Runaway Railway")],
          "ak": [("Avatar Flight of Passage", "Expedition Everest"), ("Kilimanjaro Safaris", "Avatar Flight of Passage"), ("Kali River Rapids", "Kilimanjaro Safaris"), ("Tree of Life", "Bluey's Wild World")]}

def selftest(k, doc, tpw):
    pts, adj = decode(doc); res = []
    byname = {e["name"]: e for e in tpw if (e.get("location") or {}).get("latitude")}
    def find(s):
        if s.startswith("@"): la, lo = map(float, s[1:].split(",")); return (la, lo), None
        nm = next((n for n in byname if norm(s) in norm(n)), None)
        if nm is None: return None, None
        e = byname[nm]; return (e["location"]["latitude"], e["location"]["longitude"]), doc["ents"].get(e["id"])
    def node_for(p, rec, sf):
        if rec: return (rec.get("ga", rec["g"]) if sf else rec["g"]), dist(p, pts[rec.get("ga", rec["g"]) if sf else rec["g"]])
        i = min(range(len(pts)), key=lambda i: fdist(p, pts[i])); return i, dist(p, pts[i])
    for a, b in ROUTES.get(k, []):
        (pa, ra), (pb, rb) = find(a), find(b)
        if pa is None or pb is None: res.append({"from": a, "to": b, "error": "not in ThemeParks.wiki list"}); continue
        sl = dist(pa, pb); row = {"from": a if not a.startswith("@") else "Hub (Partners statue)", "to": b, "straight_m": round(sl), "app_x1.35_m": round(sl * 1.35)}
        for sf in (False, True):
            na, da = node_for(pa, ra, sf); nb, db = node_for(pb, rb, sf)
            D = sssp(adj, [(na, da)], avoid=1 if sf else 0); v = D.get(nb, float("inf")) + db
            row["step_free_m" if sf else "network_m"] = round(v) if v < 1e9 else None
        row["ratio"] = round(row["network_m"] / sl, 2) if row["network_m"] else None
        row["app_min"] = max(1, round(sl * 1.35 / 75)); row["network_min"] = round(row["network_m"] / 75) if row["network_m"] else None   # 75 m/min; train legs count as their minutes
        res.append(row)
    # coverage: walking distance from every junction inside the park to the nearest restroom / water fountain
    park = []; ox = 0; oy = 0; f = doc["outline"]
    for i in range(0, len(f), 2): ox += f[i]; oy += f[i + 1]; park.append((doc["o"][0] + ox * doc["q"], doc["o"][1] + oy * doc["q"]))
    inside = [i for i, p in enumerate(pts) if pip(p, park)]
    cov = {}
    for cat in ("wc", "water"):
        srcs = []
        for item in doc["poi"].get(cat, []):
            p = (doc["o"][0] + item[0] * doc["q"], doc["o"][1] + item[1] * doc["q"])
            i = min(range(len(pts)), key=lambda i: fdist(p, pts[i])); srcs.append((i, dist(p, pts[i])))
        if not srcs: continue
        D = sssp(adj, srcs, avoid=8); ds = sorted(D[i] for i in inside if i in D)
        cov[cat] = {"p50_m": round(ds[len(ds) // 2]), "p95_m": round(ds[int(len(ds) * .95)]), "max_m": round(ds[-1]), "junctions_without_one_on_foot": len(inside) - len(ds)}
    return res, cov

# ----------------------------------------------------------------------------- main
def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))          # repo root (tools/..)
    ap = argparse.ArgumentParser(description="Build data/maps/park_<k>.json from OpenStreetMap + ThemeParks.wiki")
    ap.add_argument("--out", default=os.path.join(root, "data", "maps")); ap.add_argument("--cache", default=os.path.join(root, ".cache", "park_maps"))
    ap.add_argument("--parks", default="mk,ep,hs,ak"); ap.add_argument("--report", default=None, help="build report path (default: <cache>/build_report.json, not published)")
    ap.add_argument("--max-age-h", type=float, default=20); ap.add_argument("--no-bg", action="store_true")
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True); os.makedirs(a.cache, exist_ok=True)
    keys = a.parks.split(",")
    ids = ",".join(str(PARKS[k][1]) for k in keys)
    outl = cached(a.cache, "outlines", a.max_age_h * 7, lambda: overpass(f"[out:json][timeout:60];way(id:{ids});out geom;"))
    outlines = {e["id"]: [(g["lat"], g["lon"]) for g in e["geometry"]] for e in outl["elements"]}
    report = {}
    for k in keys:
        name, wid, pid, appbox = PARKS[k]; park = outlines[wid]
        box = [round(min(appbox[0], min(p[0] for p in park)) - 0.0012, 4), round(min(appbox[1], min(p[1] for p in park)) - 0.0012, 4),
               round(max(appbox[2], max(p[0] for p in park)) + 0.0012, 4), round(max(appbox[3], max(p[1] for p in park)) + 0.0012, 4)]
        t0 = time.time()
        raw = cached(a.cache, f"osm_{k}", a.max_age_h, lambda: overpass(park_query(box)))
        tpw = cached(a.cache, f"tpw_{k}", a.max_age_h, lambda: http(TPW.format(pid), timeout=60))["children"]
        osm = OSM(raw)
        doc, st = build_park(k, osm, park, box, tpw, with_bg=not a.no_bg)
        s = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
        path = os.path.join(a.out, f"park_{k}.json"); open(path, "wb").write(s)
        parts = {key: (len(json.dumps(doc[key], separators=(",", ":"), ensure_ascii=False).encode()), len(gzip.compress(json.dumps(doc[key], separators=(",", ":"), ensure_ascii=False).encode(), 9))) for key in doc if isinstance(doc[key], (list, dict))}
        routes, cov = selftest(k, doc, tpw)
        st.update(bytes=len(s), gzip=len(gzip.compress(s, 9)), bytes_without_bg=len(s) - (parts.get("bg", (0, 0))[0]), parts={x: {"bytes": y[0], "gzip": y[1]} for x, y in parts.items()},
                  osm_base=osm.base, query_box=box, build_s=round(time.time() - t0, 1), routes=routes, coverage=cov)
        report[k] = st
        print(f"{k}: {len(s)/1024:.1f} KB ({st['gzip']/1024:.1f} KB gz), without bg {st['bytes_without_bg']/1024:.1f} KB; junctions {st['junctions']} edges {st['edges']} "
              f"lands {st['lands']} ents {st['ents']} footprints {st['footprints']} matches {st['matches']}")
        for r in routes: print("   ", r)
        print("    coverage", cov)
    json.dump(report, open(a.report or os.path.join(a.cache, "build_report.json"), "w"), indent=1, ensure_ascii=False)
    with open(os.path.join(a.out, "README.txt"), "w") as f:
        f.write(LICENSE_NOTE.format(date=datetime.date.today().isoformat(), base=", ".join(sorted({str(r.get("osm_base")) for r in report.values()}))))

LICENSE_NOTE = """park_<mk|ep|hs|ak>.json - Magic Companion park map data (built {date} by tools/build_park_maps.py).
OSM data timestamp(s): {base}

These files are a Derivative Database of OpenStreetMap data, (c) OpenStreetMap contributors,
made available under the Open Database License (ODbL) 1.0: https://opendatacommons.org/licenses/odbl/1-0/
Attribution: "(c) OpenStreetMap contributors" - https://www.openstreetmap.org/copyright
The map UI must show that attribution whenever these files are drawn. The build script that produced them
(tools/build_park_maps.py) is public in this repository so anyone can reproduce or improve the data.
Entity ids and names are ThemeParks.wiki identifiers used only to join live data; no live data is stored here.
Fix mistakes upstream in OpenStreetMap; the next build picks them up.
"""

if __name__ == "__main__":
    main()

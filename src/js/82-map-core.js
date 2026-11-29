/* ---------- park map: pure logic (MC.mapcore) ----------
   Pure, dependency-free park-map logic shared by the browser map (MC.map, 83-map-ui.js) and Node (test/map-core.test.js).
   Reads data/maps/park_<k>.json (built by tools/build_park_maps.py; © OpenStreetMap contributors, ODbL 1.0).
   No DOM, no fetch. Everything here is deterministic given its inputs (pass `now` explicitly).
   Walking model: 75 m/min on the OSM footpath graph; train links (AK Wildlife Express) cost their minutes (UNVERIFIED 12 min). */
(function (root) {
  "use strict";
  const WALK_M_PER_MIN = 75;
  const PARKS = {
    mk: { id: "75ea578a-adc8-4116-a54d-dccb60765ef9", name: "Magic Kingdom", short: "Magic Kingdom", entry: [28.4162, -81.5810] },
    ep: { id: "47f90d2c-e191-4239-a466-5892ef59a88b", name: "EPCOT", short: "EPCOT", entry: [28.3752, -81.5493] },
    hs: { id: "288747d1-8b4f-4a64-867e-ea7c9b27bad8", name: "Hollywood Studios", short: "Hollywood Studios", entry: [28.3579, -81.5588] },
    ak: { id: "1c84a229-8862-4648-9c71-378ddd2c7693", name: "Animal Kingdom", short: "Animal Kingdom", entry: [28.3553, -81.5903] },
  };
  // Land tints (hue only; opacity comes from the theme). Unknown lands fall back to a neutral.
  const LAND_HUE = {
    "Main Street, U.S.A.": "#e85d75", "Adventureland": "#2a9d8f", "Frontierland": "#d4882b", "Liberty Square": "#3d5a98",
    "Fantasyland": "#b05cc9", "Storybook Circus": "#e0559b", "Tomorrowland": "#2f8fd8",
    "World Celebration / Discovery / Nature": "#2f8fd8", "World Showcase": "#d4882b",
    "Hollywood Boulevard": "#e85d75", "Sunset Boulevard": "#d4882b", "Echo Lake": "#2f8fd8", "Grand Avenue": "#8a6d3b",
    "Commissary Lane": "#6b7bb0", "Animation Courtyard": "#b05cc9", "Pixar Place": "#2a9d8f", "Toy Story Land": "#e0a72b",
    "Star Wars: Galaxy’s Edge": "#7d6a58", "Star Wars: Galaxy's Edge": "#7d6a58",
    "Oasis": "#2a9d8f", "Discovery Island": "#3f9d4f", "Africa": "#d4882b", "Asia": "#d6453b", "Pandora: The World of Avatar": "#3a7bd5",
    "Rafiki's Planet Watch": "#7a9a3f", "Construction area (former DinoLand U.S.A.)": "#8a8f9c",
  };
  const POI_KINDS = { wc: "Restroom", water: "Water fountain", aid: "First Aid", baby: "Baby Care", aed: "AED", guest: "Guest Relations",
    lockers: "Lockers", rental: "Stroller & wheelchair rental", atm: "ATM", strollerpark: "Stroller parking", package: "Package pickup" };

  // ---------------------------------------------------------------- geometry
  function metres(a, b) {
    const r = Math.PI / 180, dla = (b[0] - a[0]) * r, dlo = (b[1] - a[1]) * r;
    const h = Math.sin(dla / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dlo / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function inRing(p, r) {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const yi = r[i][0], xi = r[i][1], yj = r[j][0], xj = r[j][1];
      if ((yi > p[0]) !== (yj > p[0]) && p[1] < xi + (p[0] - yi) * (xj - xi) / (yj - yi)) inside = !inside;
    }
    return inside;
  }
  function circle(c, m, n) {   // GeoJSON ring [lon, lat] of a circle of radius m metres
    n = n || 40; const out = [];
    for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI; out.push([c[1] + m / (111320 * Math.cos(c[0] * Math.PI / 180)) * Math.cos(a), c[0] + m / 110540 * Math.sin(a)]); }
    return out;
  }
  function bboxOf(points) {
    let s = 90, w = 180, n = -90, e = -180;
    for (const p of points) { if (p[0] < s) s = p[0]; if (p[0] > n) n = p[0]; if (p[1] < w) w = p[1]; if (p[1] > e) e = p[1]; }
    return [s, w, n, e];
  }

  // ---------------------------------------------------------------- decode park_<k>.json
  function decode(doc, key) {
    const q = doc.q, o = doc.o, P = (a, b) => [o[0] + a * q, o[1] + b * q];
    const ring = f => { const r = []; let a = 0, b = 0; for (let i = 0; i < f.length; i += 2) { a += f[i]; b += f[i + 1]; r.push(P(a, b)); } return r; };
    const pts = []; for (let i = 0; i < doc.nodes.length; i += 2) pts.push(P(doc.nodes[i], doc.nodes[i + 1]));
    const edges = [], adj = pts.map(() => []);
    for (const e of doc.edges) {
      const line = [pts[e[0]]];
      if (e[3]) { let a = doc.nodes[2 * e[0]], b = doc.nodes[2 * e[0] + 1]; for (let i = 0; i < e[3].length; i += 2) { a += e[3][i]; b += e[3][i + 1]; line.push(P(a, b)); } }
      line.push(pts[e[1]]);
      let len = 0; for (let i = 1; i < line.length; i++) len += metres(line[i - 1], line[i]);
      const id = edges.push({ a: e[0], b: e[1], f: e[2], line, len }) - 1;
      adj[e[0]].push(id); adj[e[1]].push(id);
    }
    for (const x of doc.xfer || []) {
      const id = edges.push({ a: x[0], b: x[1], f: 8, line: [pts[x[0]], pts[x[1]]], len: 0, min: x[2], label: x[3] }) - 1;
      adj[x[0]].push(id); adj[x[1]].push(id);
    }
    const lands = doc.lands.map((l, i) => ({ i, name: l.n, ring: ring(l.r), label: P(l.c[0], l.c[1]), closed: !!l.x,
      hue: LAND_HUE[l.n] || "#8a8f9c", anchors: (l.a || []).map(x => ({ p: P(x[0], x[1]), name: x[2] })) }));
    const poi = {};
    for (const k of Object.keys(doc.poi)) poi[k] = doc.poi[k].map((x, i) => ({ id: k + ":" + i, kind: k, p: P(x[0], x[1]), info: x[2] }));
    const ents = {};
    for (const id of Object.keys(doc.ents)) {
      const r = doc.ents[id];
      ents[id] = { id, name: r.n, type: r.t, g: r.g, ga: r.ga, d: r.d || 0, land: r.l !== undefined && lands[r.l] ? lands[r.l].name : null,
        p: r.p ? P(r.p[0], r.p[1]) : pts[r.g], footprint: r.f ? ring(r.f) : null, osm: r.o || r.in || null };
    }
    const bg = doc.bg ? Object.fromEntries(Object.keys(doc.bg).map(k => [k, doc.bg[k].map(f => f.map(ring))])) : null;
    const outline = ring(doc.outline);
    const meta = PARKS[key] || Object.values(PARKS).find(p => p.id === doc.id) || {};
    const pk = key || Object.keys(PARKS).find(k => PARKS[k].id === doc.id);
    return { key: pk, id: doc.id, name: doc.park, built: doc.built, osmBase: doc.osm_base, attribution: doc.attribution,
      pts, edges, adj, lands, poi, ents, bg, outline, bbox: bboxOf(outline), entry: meta.entry || null, _snapCache: {} };
  }

  // A stand-in park when park_<k>.json can't be loaded: pins from the app's ThemeParks.wiki positions
  // (pts: {id: [lat, lon, "A"|"R"|"S", name]}), the outline from a bounding box, no paths (routing goes straight x 1.35).
  function synth(key, pts, box) {
    const meta = PARKS[key] || {}, ents = {};
    for (const id of Object.keys(pts || {})) { const x = pts[id]; ents[id] = { id, name: x[3], type: x[2], g: -1, d: 0, land: null, p: [x[0], x[1]], footprint: null, osm: null }; }
    const outline = box ? [[box[0], box[1]], [box[0], box[3]], [box[2], box[3]], [box[2], box[1]]] : [];
    return { key, id: meta.id, name: meta.name, straight: true, pts: [], edges: [], adj: [], lands: [], poi: {}, ents, bg: null, outline,
      bbox: box ? box.slice() : bboxOf(Object.values(ents).map(e => e.p)), entry: meta.entry || null, _snapCache: {} };
  }

  // ---------------------------------------------------------------- routing
  const usable = (e, o) => !((o.stepFree && e.f & 1) || (o.noTrain && e.f & 8));
  // cost of walking an edge: metres, with an optional penalty on uncovered edges when the walker prefers shade/cover
  const edgeCost = (e, o) => e.f & 8 ? e.min * WALK_M_PER_MIN : e.len * (o.shade && !(e.f & 4) ? 1.25 : 1);

  // Snap a free point onto the nearest usable edge. Returns seeds with partial polylines so drawn routes follow the path.
  function snap(park, p, o) {
    o = o || {};
    const kx = Math.cos(p[0] * Math.PI / 180); let best = null;
    for (let id = 0; id < park.edges.length; id++) {
      const e = park.edges[id]; if (e.f & 8 || !usable(e, o)) continue;
      let along = 0;
      for (let i = 1; i < e.line.length; i++) {
        const A = e.line[i - 1], B = e.line[i];
        const dx = (B[1] - A[1]) * kx, dy = B[0] - A[0], L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, (((p[1] - A[1]) * kx) * dx + (p[0] - A[0]) * dy) / L2)) : 0;
        const Q = [A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])], seg = metres(A, B);
        // cheap planar distance for the comparison, haversine only for the winner
        const ddx = (p[1] - Q[1]) * kx, ddy = p[0] - Q[0], d2 = ddx * ddx + ddy * ddy;
        if (!best || d2 < best.d2) best = { id, d2, at: along + t * seg, Q, i };
        along += seg;
      }
    }
    if (!best) return null;
    const e = park.edges[best.id], off = metres(p, best.Q), f = o.shade && !(e.f & 4) ? 1.25 : 1;
    const toA = [best.Q].concat(e.line.slice(0, best.i).reverse()), toB = [best.Q].concat(e.line.slice(best.i));
    return { edge: best.id, off, Q: best.Q, at: best.at, point: p,
      seeds: [{ v: e.a, m: off + best.at, c: off + best.at * f, line: toA }, { v: e.b, m: off + e.len - best.at, c: off + (e.len - best.at) * f, line: toB }] };
  }
  // Resolve a route end: entity id, POI object, {p:[lat,lon]} or [lat, lon]
  function endpoint(park, x, o) {
    if (typeof x === "string") {
      const r = park.ents[x]; if (!r) return null;
      const v = o.stepFree && r.ga !== undefined ? r.ga : r.g;
      // entities: the route starts/ends on the path at the snapped junction (a proxy for the queue entrance), not at the pin
      return { point: null, ent: r, seeds: [{ v, m: r.d, c: r.d, line: [park.pts[v]] }], off: r.d };
    }
    if (x && x.kind && x.p) {      // POI: cache its snap per routing mode
      const key = x.id + (o.stepFree ? "|sf" : "") + (o.shade ? "|sh" : "");
      return park._snapCache[key] || (park._snapCache[key] = snap(park, x.p, o));
    }
    const p = Array.isArray(x) ? x : x && x.p;
    return p ? snap(park, p, o) : null;
  }

  // One Dijkstra from `from` over the whole park; then distTo/pathTo answer any number of targets cheaply.
  function field(park, from, opts) {
    const o = Object.assign({}, opts || {});
    if (park.straight) { const p = pointOf(park, from); return p ? { park, opts: o, straight: true, from: { point: p } } : null; }
    const A = endpoint(park, from, o); if (!A) return null;
    const n = park.pts.length, C = new Float64Array(n).fill(Infinity), M = new Float64Array(n).fill(Infinity),
      T = new Float64Array(n), prev = new Int32Array(n).fill(-1), seedOf = new Int32Array(n).fill(-1);
    const H = [];
    const push = (d, v) => { H.push([d, v]); let i = H.length - 1; while (i) { const j = (i - 1) >> 1; if (H[j][0] <= H[i][0]) break; const t = H[i]; H[i] = H[j]; H[j] = t; i = j; } };
    const pop = () => { const top = H[0], last = H.pop(); if (H.length) { H[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
      if (l < H.length && H[l][0] < H[m][0]) m = l; if (r < H.length && H[r][0] < H[m][0]) m = r; if (m === i) break; const t = H[i]; H[i] = H[m]; H[m] = t; i = m; } } return top; };
    A.seeds.forEach((s, k) => { if (s.c < C[s.v]) { C[s.v] = s.c; M[s.v] = s.m; seedOf[s.v] = k; push(s.c, s.v); } });
    while (H.length) {
      const top = pop(), d = top[0], u = top[1]; if (d > C[u]) continue;
      const list = park.adj[u];
      for (let k = 0; k < list.length; k++) {
        const e = park.edges[list[k]]; if (!usable(e, o)) continue;
        const v = e.a === u ? e.b : e.a, nd = d + edgeCost(e, o);
        if (nd < C[v]) { C[v] = nd; M[v] = M[u] + (e.f & 8 ? 0 : e.len); T[v] = T[u] + (e.f & 8 ? e.min : 0); prev[v] = list[k]; seedOf[v] = -1; push(nd, v); }
      }
    }
    return { park, opts: o, from: A, C, M, T, prev, seedOf };
  }
  function bestEnd(F, B) {
    let best = null;
    for (const s of B.seeds) {
      const c = F.C[s.v] + s.c; if (!isFinite(c)) continue;
      if (!best || c < best.c) best = { c, m: F.M[s.v] + s.m, t: F.T[s.v], v: s.v, seed: s };
    }
    // start and target on the same edge: walk directly along it
    if (F.from.edge !== undefined && B.edge !== undefined && F.from.edge === B.edge) {
      const m = F.from.off + Math.abs(F.from.at - B.at) + B.off;
      if (!best || m <= best.m) best = { c: m, m, t: 0, v: -1, direct: true };
    }
    return best;
  }
  const minutesFor = (m, t) => Math.max(1, Math.round(m / WALK_M_PER_MIN + (t || 0)));
  // Without a walking network (the park file failed to load): straight line x 1.35, the app's old rule.
  const STRAIGHT_K = 1.35;
  function pointOf(park, x) {
    if (typeof x === "string") return park.ents[x] ? park.ents[x].p : null;
    if (x && x.kind && x.p) return x.p;
    return Array.isArray(x) ? x : x && x.p || null;
  }
  function straightTo(F, target) {
    const q = pointOf(F.park, target); if (!q) return null;
    const m = metres(F.from.point, q) * STRAIGHT_K;
    return { metres: Math.round(m), minutes: minutesFor(m, 0), trainMin: 0, train: [], line: [F.from.point, q], straight: true };
  }
  function distTo(F, target) {
    if (!F) return null;
    if (F.straight) return straightTo(F, target);
    const B = endpoint(F.park, target, F.opts); if (!B) return null;
    const b = bestEnd(F, B); if (!b) return null;
    return { metres: Math.round(b.m), minutes: minutesFor(b.m, b.t), trainMin: b.t, node: b.v };
  }
  function pathTo(F, target) {
    if (!F) return null;
    if (F.straight) return straightTo(F, target);
    const park = F.park, B = endpoint(park, target, F.opts); if (!B) return null;
    const b = bestEnd(F, B); if (!b) return null;
    const start = F.from.point || null;
    let line, legs = [];
    if (b.direct) line = [start, F.from.Q, B.Q, B.point];
    else {
      const mid = [park.pts[b.v]]; let v = b.v;
      while (F.prev[v] >= 0) {
        const e = park.edges[F.prev[v]], fwd = e.b === v;
        if (e.f & 8) legs.unshift({ label: e.label, minutes: e.min });
        const seg = fwd ? e.line.slice(0, -1).reverse() : e.line.slice(1);
        for (const s of seg) mid.push(s);
        v = fwd ? e.a : e.b;
      }
      mid.reverse();
      const sk = F.seedOf[v], sline = sk >= 0 ? F.from.seeds[sk].line : [park.pts[v]];
      line = [start].concat(sline.slice(0, -1), mid, b.seed.line.slice().reverse().slice(1), [B.point || null]);
    }
    const clean = []; for (const p of line) { const l = clean[clean.length - 1]; if (p && (!l || l[0] !== p[0] || l[1] !== p[1])) clean.push(p); }
    return { metres: Math.round(b.m), minutes: minutesFor(b.m, b.t), trainMin: b.t, train: legs, line: clean };
  }
  function route(park, from, to, opts) { return pathTo(field(park, from, opts), to); }
  // point at half the walking length (for the ETA chip) and the heading of the line there
  function midpoint(line) {
    let total = 0; const seg = [];
    for (let i = 1; i < line.length; i++) { const d = metres(line[i - 1], line[i]); seg.push(d); total += d; }
    let acc = 0;
    for (let i = 0; i < seg.length; i++) {
      if (acc + seg[i] >= total / 2) {
        const t = seg[i] ? (total / 2 - acc) / seg[i] : 0, A = line[i], B = line[i + 1];
        const horiz = Math.abs((B[1] - A[1]) * Math.cos(A[0] * Math.PI / 180)) > Math.abs(B[0] - A[0]);
        return { p: [A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])], horiz };
      }
      acc += seg[i];
    }
    return { p: line[0], horiz: true };
  }

  // ---------------------------------------------------------------- places
  function landAt(park, p) {
    for (const l of park.lands) {
      if (!inRing(p, l.ring)) continue;
      if (!l.anchors.length) return { name: l.name, land: l };
      let best = l.anchors[0], bd = Infinity;
      for (const a of l.anchors) { const d = metres(p, a.p); if (d < bd) { bd = d; best = a; } }
      return { name: best.name, land: l };
    }
    return insidePark(park, p) ? { name: park.name, land: null } : null;
  }
  const insidePark = (park, p) => park.outline.length > 2 && inRing(p, park.outline);
  function distanceToPark(park, p) {   // straight-line metres to the nearest outline vertex (0 inside)
    if (insidePark(park, p)) return 0;
    let best = Infinity; for (const q of park.outline) { const d = metres(p, q); if (d < best) best = d; } return best;
  }
  // POIs of a kind ranked by walking time from the field origin. Each: {poi, metres, minutes, flags}
  function nearestPois(F, kind, limit) {
    const list = (F.park.poi[kind] || []).map(poi => { const r = distTo(F, poi); return r ? Object.assign({ poi }, r) : null; }).filter(Boolean);
    list.sort((a, b) => a.metres - b.metres);
    return limit ? list.slice(0, limit) : list;
  }
  const wcFlags = poi => { const f = typeof poi.info === "number" ? poi.info : 0; return { changing: !!(f & 1), wheelchair: !!(f & 2), companion: !!(f & 4) }; };

  // ---------------------------------------------------------------- live data (v1 shape: data[parkId] = {rides, dining, shows, err})
  const waitBand = w => (w === null || w === undefined) ? 0 : w <= 20 ? 0 : w <= 45 ? 1 : 2;
  const isOpen = r => r && r.status === "OPERATING";
  function llState(r) {   // ⚡ Multi Pass return time / $ Single Pass price
    const m = r.ll && r.ll.s === "AVAILABLE" ? r.ll : null, s = r.llp && r.llp.s === "AVAILABLE" ? r.llp : null;
    if (!m && !s) return null;
    return { kind: m ? "multi" : "single", t: (m || s).t || null, price: s && s.price || null };
  }
  // Best next rides: open, wait posted, ranked by walk + wait (ties: popularity rank). Needs a field from the user.
  function rankRides(park, rides, F, opts) {
    opts = opts || {};
    const out = [];
    for (const r of rides || []) {
      if (!isOpen(r) || typeof r.wait !== "number" || !park.ents[r.id]) continue;
      if (opts.maxWait !== undefined && r.wait > opts.maxWait) continue;
      const w = distTo(F, r.id); if (!w) continue;
      // opts.adjust(ride, walkMinutes) -> the wait expected on arrival (e.g. the hourly prediction's trend); posted wait otherwise
      let exp = r.wait;
      if (opts.adjust) { const a = opts.adjust(r, w.minutes); if (typeof a === "number" && isFinite(a)) exp = Math.max(0, a); }
      out.push({ ride: r, walk: w, expWait: exp, score: w.minutes + exp });
    }
    out.sort((a, b) => a.score - b.score || (a.ride.rank || 999) - (b.ride.rank || 999) || a.ride.name.localeCompare(b.ride.name));
    return opts.limit ? out.slice(0, opts.limit) : out;
  }
  const BUFFER = { fire: 30, parade: 30, show: 10 };
  // Upcoming shows with countdown and "leave by" = start − walk − buffer (10 min; 30 for fireworks and parades)
  function upcomingShows(park, shows, F, now, horizonH) {
    const out = [], end = now + (horizonH || 12) * 3600e3;
    for (const s of shows || []) {
      const t = (s.times || []).map(x => Date.parse(x)).filter(x => x > now - 5 * 60e3 && x < end).sort((a, b) => a - b)[0];
      if (!t) continue;
      const kind = s.kind || "show", w = F && park.ents[s.id] ? distTo(F, s.id) : null, buffer = BUFFER[kind] || 10;
      const leaveBy = w ? t - (w.minutes + buffer) * 60e3 : null;
      out.push({ show: s, t, inMin: Math.round((t - now) / 60e3), walk: w, buffer, leaveBy, late: leaveBy !== null && leaveBy < now, located: !!park.ents[s.id] });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  // ThemeParks.wiki /entity/<park>/live -> v1 data shape (same rules as v1 mapRides/mapDining/mapShows, trimmed)
  function adaptLive(json, now) {
    now = now || Date.now();
    const list = json && Array.isArray(json.liveData) ? json.liveData : [];
    const stuck = (st, upd) => (st === "OPERATING" && upd && now - upd > 18 * 3600e3) ? "STALE" : (st || "UNKNOWN");
    const ll = q => { if (!q || !q.state) return null; const t = q.returnStart ? Date.parse(q.returnStart) : NaN; const o = { s: q.state, t: isNaN(t) ? null : t };
      if (q.price && q.price.formatted) o.price = q.price.formatted; return o; };
    const kind = n => { n = (n || "").toLowerCase();
      if (/\b(parade|cavalcade|pageant|festival of fantasy)\b/.test(n)) return "parade";
      if (/(fireworks|happily ever after|luminous|fantasmic|harmonious|wishes|enchantment)/.test(n)) return "fire"; return "show"; };
    const rides = list.filter(e => !["RESTAURANT", "SHOW", "SHOP", "STORE", "RETAIL"].includes(e.entityType)).map(e => {
      const w = e.queue && e.queue.STANDBY ? e.queue.STANDBY.waitTime : null, upd = Date.parse(e.lastUpdated);
      return { id: e.id, name: e.name, status: stuck(e.status, upd), wait: typeof w === "number" ? w : null, rank: null,
        single: e.queue && e.queue.SINGLE_RIDER && typeof e.queue.SINGLE_RIDER.waitTime === "number" ? e.queue.SINGLE_RIDER.waitTime : null,
        ll: ll(e.queue && e.queue.RETURN_TIME), llp: ll(e.queue && e.queue.PAID_RETURN_TIME), upd: upd || null };
    });
    const dining = list.filter(e => e.entityType === "RESTAURANT").map(e => { const avail = {};
      (e.diningAvailability || []).forEach(a => { if (typeof a.partySize === "number" && typeof a.waitTime === "number") avail[a.partySize] = a.waitTime; });
      const upd = Date.parse(e.lastUpdated); return { id: e.id, name: e.name, status: stuck(e.status, upd), avail, upd: upd || null }; });
    const perf = t => { if (!t || !t.startTime) return false; const a = Date.parse(t.startTime), b = t.endTime ? Date.parse(t.endTime) : NaN;
      return !isNaN(a) && a > now - 18 * 3600e3 && a < now + 36 * 3600e3 && (isNaN(b) || b - a < 90 * 60e3); };
    const shows = list.filter(e => e.entityType !== "RESTAURANT" && Array.isArray(e.showtimes) && e.showtimes.length)
      .map(e => ({ id: e.id, name: e.name, kind: kind(e.name), times: e.showtimes.filter(perf).map(t => t.startTime) })).filter(s => s.times.length);
    return { rides, dining, shows, err: null };
  }
  function parkKey(x) {
    if (!x) return null;
    if (typeof x === "object") x = x.key || x.id || x.slug || x.name;
    x = String(x);
    if (PARKS[x]) return x;
    const l = x.toLowerCase();
    for (const k of Object.keys(PARKS)) if (PARKS[k].id === x || PARKS[k].name.toLowerCase() === l) return k;
    if (/magic/.test(l)) return "mk"; if (/epcot/.test(l)) return "ep"; if (/hollywood|studios/.test(l)) return "hs"; if (/animal/.test(l)) return "ak";
    return null;
  }
  const fmtClock = (ms, tz) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz || "America/New_York" });
  const shortName = n => String(n || "").replace(/^Walt Disney World Railroad - /, "Railroad · ").replace(" - Journey of The Little Mermaid", "")
    .replace("Tomorrowland Transit Authority PeopleMover", "PeopleMover").replace(/^Walt Disney's /, "").replace(/^Disney's /, "").replace(/^The /, "")
    .replace(/^Star Wars: /, "").replace(/^Avatar /, "").replace(/ at [A-Z][\w' ]+(Hall|Grotto|Theater|Theatre|Hollow|Square|Stage)$/, "");

  const api = { WALK_M_PER_MIN, PARKS, LAND_HUE, POI_KINDS, metres, inRing, circle, bboxOf, decode, snap, field, distTo, pathTo, route, midpoint,
    landAt, insidePark, distanceToPark, synth, nearestPois, wcFlags, waitBand, isOpen, llState, rankRides, upcomingShows, adaptLive, parkKey, fmtClock, shortName };
  root.MC = root.MC || {}; root.MC.mapcore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);

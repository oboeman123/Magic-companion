/* ---------- park map: the map view (MC.map) ----------
   Needs MC.mapcore (82-map-core.js), the app's icons (02-icons.js) and 80-map.css. 84-park-map.js mounts it in #mapSheet.
   Engine: MapLibre GL 4.7.1 (lazy-loaded, SRI) over OpenFreeMap vector tiles with our own muted style whose colours come
   from the design tokens (re-read on every theme change), or Leaflet 1.9.4 drawing the park file itself when WebGL is
   missing (plus OpenStreetMap raster tiles when the park file couldn't load either). Pins, labels, the GPS dot and the
   bottom sheet are DOM, shared by both engines. Location never leaves the device: routes are computed on the phone.
   Data © OpenStreetMap contributors (ODbL); tiles OpenFreeMap / OpenMapTiles. */
(function (root) {
  "use strict";
  if (typeof document === "undefined") return;
  const D = document, C = () => root.MC.mapcore;
  const LIBS = {
    maplibre: { js: ["https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js", "https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js"],
      jsSri: "sha384-SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj",
      css: ["https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css", "https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css"],
      cssSri: "sha384-MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V" },
    leaflet: { js: ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"],
      jsSri: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=",
      css: ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css"],
      cssSri: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" },
  };
  const TILEJSON = "https://tiles.openfreemap.org/planet";
  const CFG = {
    dataBase: "data/maps/",      // where park_<k>.json live
    loadPark: null,              // optional (key) => Promise<doc>  (e.g. inlined data in the single-file build)
    container: null,             // element to mount into; default: a full-screen overlay on <body>
    engine: "auto",              // "auto" | "maplibre" | "leaflet"
    tiles: true,                 // OpenFreeMap basemap under the park layers (MapLibre only)
    autoLocate: true,            // start watching GPS when the map opens (prompts the first time)
    now: () => Date.now(),
    getRideInfo: null,           // (id, name) => {img, desc, height} | Promise | null   (photos / descriptions)
    getRestaurantInfo: null,     // (id, name) => {img, desc} | Promise | null
    getForecast: null,           // (parkKey, rideId) => {bars:[{label, wait, now}], text} | null  (never faked here)
    rideMeta: null,              // (parkKey, ride) => {vs: {delta}, trend: "up"|"down", best: "text"} | null   (card extras)
    rideAdjust: null,            // (parkKey, ride, walkMin) => expected wait on arrival | null   (ranking)
    decorateDetail: null,        // (actsElement, item, parkKey) => void   (host adds its own buttons, e.g. down-ride alerts)
    parkFallback: null,          // (key) => Promise<park> | park   a stand-in when the park file can't load (MC.mapcore.synth)
    onLocate: null,              // () => void   the host starts location updates and feeds setPosition()
    onOpenRide: null, onOpenRestaurant: null, onClose: null, onSelect: null, onParkChange: null,
    storageKey: "mc.map.prefs.v1",
  };
  const LENSES = [
    ["rides", "Rides"], ["short", "Short waits"], ["wc", "Restrooms"], ["water", "Water"], ["aid", "First aid"], ["shows", "Shows soon"], ["food", "Food"]];
  // Icons: the app's own line icons (02-icons.js), so the map matches every other page.
  const IC = {};
  Object.entries({ walk: "walk", bolt: "bolt", close: "x", chev: "down", back: "back", locate: "nav", follow: "navOn", compass: "compass",
    opts: "sliders", wc: "wc", drop: "drop", plus: "plus", star: "star", note: "music", spark: "sparkle", fork: "utensils", ride: "ride",
    clock: "clock", access: "access", shade: "shade", train: "train", alert: "alert", up: "up", dn: "dn", chevR: "chev" })
    .forEach(([k, n]) => { IC[k] = typeof iconHTML === "function" ? iconHTML(n) : ""; });
  const esc = s => String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const h = (tag, cls, html) => { const e = D.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  // the app's five-step wait scale (40-views.js), so a 45 on the map is the same colour as a 45 everywhere else
  const band = w => typeof waitBand === "function" ? waitBand(w) : (w <= 10 ? 0 : w <= 25 ? 1 : w <= 45 ? 2 : w <= 70 ? 3 : 4);

  // ------------------------------------------------------------------ state
  const S = {
    inited: false, open: false, el: null, ui: {}, key: null, park: null, parks: {}, live: {}, engine: null, engineKind: null,
    lens: "rides", sel: null, detail: null, sheetH: "half", me: null, heading: null, headAcc: null, follow: 0, watchId: null,
    F: null, Fat: null, Fpos: null, items: [], rankAt: 0, lastInteract: 0, markers: { ride: {}, lens: [], land: [], me: null, eta: null },
    prefs: { stepFree: false, shade: false }, metrics: {}, downSeen: {}, loading: null, msg: "",
  };
  try { Object.assign(S.prefs, JSON.parse(localStorage.getItem(CFG.storageKey) || "{}")); } catch (e) { /* storage blocked */ }
  const savePrefs = () => { try { localStorage.setItem(CFG.storageKey, JSON.stringify(S.prefs)); } catch (e) { /* ignore */ } };
  const now = () => CFG.now();
  const clock = ms => C().fmtClock(ms);
  const liveOf = () => S.live[S.key] || { rides: [], dining: [], shows: [] };

  // ------------------------------------------------------------------ library loading (SRI, CDN fallback)
  const loaded = {};
  function loadCss(urls, sri) {
    return new Promise(res => {
      const tryAt = i => {
        if (i >= urls.length) return res(false);
        const l = D.createElement("link"); l.rel = "stylesheet"; l.href = urls[i]; l.integrity = sri; l.crossOrigin = "anonymous";
        l.onload = () => res(true); l.onerror = () => { l.remove(); tryAt(i + 1); }; D.head.appendChild(l);
      };
      tryAt(0);
    });
  }
  function loadJs(urls, sri, ready) {
    return new Promise((res, rej) => {
      if (ready()) return res();
      const tryAt = i => {
        if (i >= urls.length) return rej(new Error("The map library couldn’t load. Check your connection and try again."));
        const s = D.createElement("script"); s.src = urls[i]; s.integrity = sri; s.crossOrigin = "anonymous"; s.async = true;
        s.onload = () => ready() ? res() : tryAt(i + 1); s.onerror = () => { s.remove(); tryAt(i + 1); }; D.head.appendChild(s);
      };
      tryAt(0);
    });
  }
  function loadLib(name) {
    if (loaded[name]) return loaded[name];
    const L = LIBS[name], ready = name === "maplibre" ? () => !!(root.maplibregl && root.maplibregl.Map) : () => !!(root.L && root.L.map);
    loaded[name] = Promise.all([loadCss(L.css, L.cssSri), loadJs(L.js, L.jsSri, ready)]).catch(e => { delete loaded[name]; throw e; });
    return loaded[name];
  }
  function hasWebGL() {
    try { const c = D.createElement("canvas"); return !!(root.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl") || c.getContext("experimental-webgl"))); }
    catch (e) { return false; }
  }

  // ------------------------------------------------------------------ palette from CSS variables (design tokens recolor the map)
  // Every colour is a design token (80-map.css maps them onto 00-tokens.css). A probe element turns var(--x) into the
  // computed rgb() that MapLibre can parse, whatever form the token is written in.
  function palette() {
    const cs = getComputedStyle(S.el);
    if (!S.probe || !S.probe.isConnected) { S.probe = h("i", "mcm-probe"); S.probe.setAttribute("aria-hidden", "true"); S.el.appendChild(S.probe); }
    const pc = getComputedStyle(S.probe);
    const v = (n, d) => { if (!(cs.getPropertyValue(n) || "").trim()) return d; S.probe.style.color = d; S.probe.style.color = `var(${n})`; return pc.color || d; };
    const num = (n, d) => parseFloat((cs.getPropertyValue(n) || "").trim()) || d;
    return {
      bg: v("--map-base-bg", "#eef0e6"), green: v("--map-base-green", "#d3e8c8"), wood: v("--map-base-wood", "#c8e0bb"), water: v("--map-base-water", "#bfdcf2"),
      bldg: v("--map-base-bldg", "#dfe1e8"), bldgLine: v("--map-base-bldg-line", "#cfd3dd"), walk: v("--map-base-walk", "#ffffff"), walkCase: v("--map-base-walk-case", "#dcdfe6"),
      road: v("--map-base-road", "#e6e8ee"), rail: v("--map-base-rail", "#b3b9c9"), outline: v("--map-base-outline", "#c3cad9"),
      landAlpha: num("--map-land-alpha", 0.08), landLine: num("--map-land-line-alpha", 0.5),
      foot: v("--map-foot", "#d9dde6"), accent: v("--map-accent", "#3245d6"), halo: v("--map-halo", "#ffffff"), me: v("--map-me", "#2563eb"),
    };
  }
  const W = (a, b) => ["interpolate", ["exponential", 1.6], ["zoom"], 14, a, 19, b];

  // ------------------------------------------------------------------ GeoJSON from the park file
  const ll2 = p => [p[1], p[0]];
  const poly = rings => ({ type: "Polygon", coordinates: rings.map(r => r.map(ll2)) });
  const FC = features => ({ type: "FeatureCollection", features });
  function parkLayers(park) {
    const bg = [];
    if (park.bg) for (const k of Object.keys(park.bg)) for (const f of park.bg[k]) bg.push({ type: "Feature", properties: { k }, geometry: poly(f) });
    // the park's own cleaned footpaths (no queues, backstage or tunnels); open-plaza shortcuts (flag 2) are routing-only
    const walk = park.edges.filter(e => !(e.f & 8) && !(e.f & 2)).map(e => ({ type: "Feature", properties: { c: e.f & 4 ? 1 : 0 }, geometry: { type: "LineString", coordinates: e.line.map(ll2) } }));
    const lands = park.lands.map(l => ({ type: "Feature", properties: { hue: l.hue, n: l.name, x: l.closed ? 1 : 0 }, geometry: poly([l.ring]) }));
    return { bg: FC(bg), walk: FC(walk), lands: FC(lands), outline: FC([{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: park.outline.concat([park.outline[0]]).map(ll2) } }]) };
  }
  function footFC(park, sel) {
    const out = [];
    for (const id of Object.keys(park.ents)) { const e = park.ents[id]; if (e.footprint) out.push({ type: "Feature", properties: { sel: id === sel ? 1 : 0, t: e.type }, geometry: poly([e.footprint]) }); }
    return FC(out);
  }
  const lineFC = line => FC(line && line.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.map(ll2) } }] : []);
  const accFC = me => FC(me ? [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [C().circle([me.lat, me.lon], Math.max(4, Math.min(me.acc || 15, 400)))] } }] : []);

  // ------------------------------------------------------------------ MapLibre engine
  function mlStyle(pal, L, tiles) {
    const omt = (id, type, layer, extra) => Object.assign({ id, type, source: "omt", "source-layer": layer }, extra);
    const noTunnel = ["!=", ["get", "brunnel"], "tunnel"];
    const layers = [{ id: "bg", type: "background", paint: { "background-color": pal.bg } }];
    if (tiles) layers.push(
      omt("omt-green", "fill", "landcover", { filter: ["in", ["get", "class"], ["literal", ["grass", "wood", "farmland", "wetland", "scrub"]]], paint: { "fill-color": ["match", ["get", "class"], "wood", pal.wood, pal.green] } }),
      omt("omt-park", "fill", "park", { paint: { "fill-color": pal.green, "fill-opacity": 0.6 } }),
      omt("omt-water", "fill", "water", { paint: { "fill-color": pal.water } }));
    const fb = tiles ? "none" : "visible";      // park-file drawing layers: shown when there are no tiles (offline, blocked)
    layers.push(
      { id: "mc-bg-green", type: "fill", source: "mc-bg", filter: ["==", ["get", "k"], "green"], layout: { visibility: fb }, paint: { "fill-color": pal.green } },
      { id: "mc-bg-water", type: "fill", source: "mc-bg", filter: ["==", ["get", "k"], "water"], layout: { visibility: fb }, paint: { "fill-color": pal.water } },
      { id: "mc-bg-bldg", type: "fill", source: "mc-bg", filter: ["==", ["get", "k"], "bldg"], layout: { visibility: fb }, paint: { "fill-color": pal.bldg, "fill-outline-color": pal.bldgLine } });
    if (tiles) layers.push(
      omt("omt-bldg", "fill", "building", { paint: { "fill-color": pal.bldg, "fill-outline-color": pal.bldgLine } }),
      omt("omt-road", "line", "transportation", { filter: ["all", ["in", ["get", "class"], ["literal", ["minor", "service", "tertiary", "secondary", "primary", "trunk", "motorway"]]], noTunnel],
        layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": pal.road, "line-width": W(0.8, 7) } }),
      omt("omt-rail", "line", "transportation", { filter: ["in", ["get", "class"], ["literal", ["rail", "transit"]]], paint: { "line-color": pal.rail, "line-width": W(0.8, 3), "line-dasharray": [3, 2] } }));
    layers.push(
      // footpaths always come from the park file: OpenStreetMap's tiles also draw queues and backstage paths
      { id: "mc-walk-case", type: "line", source: "mc-walk", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": pal.walkCase, "line-width": W(1.5, 10) } },
      { id: "mc-walk", type: "line", source: "mc-walk", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": pal.walk, "line-width": W(0.8, 7) } },
      { id: "mc-land-fill", type: "fill", source: "mc-lands", paint: { "fill-color": ["get", "hue"], "fill-opacity": ["case", ["==", ["get", "x"], 1], pal.landAlpha * 2.5, pal.landAlpha] } },
      { id: "mc-land-line", type: "line", source: "mc-lands", paint: { "line-color": ["get", "hue"], "line-opacity": pal.landLine, "line-width": 1.4, "line-dasharray": [2, 2] } },
      { id: "mc-outline", type: "line", source: "mc-outline", paint: { "line-color": pal.outline, "line-width": W(1, 3) } },
      { id: "mc-foot", type: "fill", source: "mc-foot", filter: ["==", ["get", "sel"], 0], paint: { "fill-color": pal.foot, "fill-opacity": 0.55 } },
      { id: "mc-foot-sel", type: "fill", source: "mc-foot", filter: ["==", ["get", "sel"], 1], paint: { "fill-color": pal.accent, "fill-opacity": 0.22 } },
      { id: "mc-foot-sel-line", type: "line", source: "mc-foot", filter: ["==", ["get", "sel"], 1], paint: { "line-color": pal.accent, "line-width": 2 } },
      { id: "mc-acc", type: "fill", source: "mc-acc", paint: { "fill-color": pal.me, "fill-opacity": 0.14 } },
      { id: "mc-acc-line", type: "line", source: "mc-acc", paint: { "line-color": pal.me, "line-opacity": 0.35, "line-width": 1 } },
      { id: "mc-route-case", type: "line", source: "mc-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": pal.halo, "line-width": W(5, 13) } },
      { id: "mc-route", type: "line", source: "mc-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": pal.accent, "line-width": W(3, 8) } });
    const gj = d => ({ type: "geojson", data: d });
    const sources = { "mc-bg": gj(L.bg), "mc-walk": gj(L.walk), "mc-lands": gj(L.lands), "mc-outline": gj(L.outline), "mc-foot": gj(FC([])), "mc-acc": gj(FC([])), "mc-route": gj(FC([])) };
    if (tiles) sources.omt = { type: "vector", url: TILEJSON, attribution: "" };
    return { version: 8, sources, layers };
  }
  const ML_PAINT = { bg: [["background-color", "bg"]], "omt-park": [["fill-color", "green"]], "omt-water": [["fill-color", "water"]], "mc-bg-green": [["fill-color", "green"]],
    "mc-bg-water": [["fill-color", "water"]], "mc-bg-bldg": [["fill-color", "bldg"], ["fill-outline-color", "bldgLine"]], "omt-bldg": [["fill-color", "bldg"], ["fill-outline-color", "bldgLine"]],
    "omt-road": [["line-color", "road"]], "mc-walk-case": [["line-color", "walkCase"]], "mc-walk": [["line-color", "walk"]],
    "omt-rail": [["line-color", "rail"]], "mc-outline": [["line-color", "outline"]], "mc-foot": [["fill-color", "foot"]], "mc-foot-sel": [["fill-color", "accent"]], "mc-foot-sel-line": [["line-color", "accent"]],
    "mc-acc": [["fill-color", "me"]], "mc-acc-line": [["line-color", "me"]], "mc-route-case": [["line-color", "halo"]], "mc-route": [["line-color", "accent"]] };
  function mlEngine(el, park, pal) {
    const ml = root.maplibregl, L = parkLayers(park), b = park.bbox;
    const map = new ml.Map({ container: el, style: mlStyle(pal, L, CFG.tiles), bounds: [[b[1], b[0]], [b[3], b[2]]], fitBoundsOptions: { padding: 10 },
      attributionControl: false, maxZoom: 20, minZoom: 13, maxPitch: 0, pitchWithRotate: false, dragRotate: false, touchPitch: false, fadeDuration: 0 });
    map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation();
    let fallbackOn = !CFG.tiles, fin = null;
    // tiles failed: show the park file's own layers and stop waiting for the tiles (once the style itself is in)
    const ready = () => { if (!fin) return; if (map.style && map.style._loaded) setTimeout(fin, 0); else map.once("style.load", () => setTimeout(fin, 0)); };
    const fallback = () => { ready(); if (fallbackOn) return; fallbackOn = true; ["mc-bg-green", "mc-bg-water", "mc-bg-bldg"].forEach(id => map.getLayer(id) && map.setLayoutProperty(id, "visibility", "visible")); };
    map.on("error", e => { const m = String((e && e.error && e.error.message) || ""); if ((e && e.sourceId === "omt") || /openfreemap|Failed to fetch|NetworkError/i.test(m)) fallback(); });
    if (CFG.tiles && root.navigator && navigator.onLine === false) map.once("style.load", fallback);
    const api = {
      kind: "maplibre", map,
      marker(elm, p, anchor, offset) { const m = new ml.Marker({ element: elm, anchor: anchor || "center", offset: offset || [0, 0] }).setLngLat(ll2(p)).addTo(map);
        return { el: elm, set: q => m.setLngLat(ll2(q)), remove: () => m.remove() }; },
      geo(name, fc) { const s = map.getSource("mc-" + name); if (s) s.setData(fc); },
      fit(points, pad, maxZoom, dur) { if (!points.length) return; const bb = C().bboxOf(points);
        map.fitBounds([[bb[1], bb[0]], [bb[3], bb[2]]], { padding: pad, maxZoom: maxZoom || 18, duration: dur === undefined ? 450 : dur, bearing: map.getBearing() }); },
      center(p, pad, zoom, dur) { map.easeTo({ center: ll2(p), padding: pad, zoom: zoom === undefined ? map.getZoom() : zoom, duration: dur === undefined ? 450 : dur }); },
      zoom: () => map.getZoom(), bearing: deg => { if (deg === undefined) return map.getBearing(); map.easeTo({ bearing: deg, duration: 300 }); },
      on(ev, fn) { map.on(ev === "dragstart" ? "dragstart" : ev, fn); },
      palette(p) { for (const id of Object.keys(ML_PAINT)) if (map.getLayer(id)) for (const [prop, key] of ML_PAINT[id]) map.setPaintProperty(id, prop, p[key]);
        if (map.getLayer("omt-green")) map.setPaintProperty("omt-green", "fill-color", ["match", ["get", "class"], "wood", p.wood, p.green]);
        map.setPaintProperty("mc-land-fill", "fill-opacity", ["case", ["==", ["get", "x"], 1], p.landAlpha * 2.5, p.landAlpha]); map.setPaintProperty("mc-land-line", "line-opacity", p.landLine); },
      resize: () => map.resize(), destroy: () => map.remove(), usingFallback: () => fallbackOn,
    };
    return new Promise(res => {
      let done = false; fin = () => { if (!done) { done = true; res(api); } };
      if (fallbackOn && CFG.tiles) ready();
      let loaded = false; map.once("load", () => { loaded = true; fin(); });
      // tiles never answered: draw the park file instead (not once the map has loaded, nor after it was closed and removed)
      map.once("style.load", () => setTimeout(() => { if (!map.style) return; if (!loaded) fallback(); fin(); }, 9000));
    });
  }

  // ------------------------------------------------------------------ Leaflet engine (no WebGL): draws the park file, no tile server
  function lfEngine(el, park, pal) {
    const Lf = root.L, Ld = parkLayers(park), b = park.bbox;
    el.style.background = pal.bg;
    const map = Lf.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true, zoomSnap: 0.25, zoomDelta: 0.5, maxZoom: 20, minZoom: 14, inertia: true });
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: [10, 10], animate: false });
    const r = Lf.canvas({ padding: 0.5 });
    // No park file (straight-line mode): OpenStreetMap's own raster tiles give the pins a map to sit on.
    if (park.straight) Lf.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, maxNativeZoom: 19, className: "mcm-osm" }).addTo(map);
    const st = {
      bg: f => ({ stroke: f.properties.k === "bldg", weight: 0.6, color: pal.bldgLine, fillOpacity: 1, fillColor: f.properties.k === "water" ? pal.water : f.properties.k === "green" ? pal.green : pal.bldg }),
      walkCase: () => ({ color: pal.walkCase, weight: 6, lineCap: "round", lineJoin: "round" }), walk: () => ({ color: pal.walk, weight: 3.6, lineCap: "round", lineJoin: "round" }),
      lands: f => ({ color: f.properties.hue, weight: 1.4, opacity: pal.landLine, dashArray: "3 4", fillColor: f.properties.hue, fillOpacity: f.properties.x ? pal.landAlpha * 2.5 : pal.landAlpha }),
      outline: () => ({ color: pal.outline, weight: 2, fill: false }),
      foot: f => f.properties.sel ? { color: pal.accent, weight: 2, fillColor: pal.accent, fillOpacity: 0.22 } : { stroke: false, fillColor: pal.foot, fillOpacity: 0.55 },
      acc: () => ({ color: pal.me, weight: 1, opacity: 0.35, fillColor: pal.me, fillOpacity: 0.14 }),
      routeCase: () => ({ color: pal.halo, weight: 11, lineCap: "round", lineJoin: "round" }), route: () => ({ color: pal.accent, weight: 6, lineCap: "round", lineJoin: "round" }),
    };
    const G = {}, mk = (name, data, style) => { G[name] = Lf.geoJSON(data, { style, renderer: r, interactive: false }).addTo(map); };
    mk("bg", Ld.bg, st.bg); mk("walkCase", Ld.walk, st.walkCase); mk("walk", Ld.walk, st.walk); mk("lands", Ld.lands, st.lands); mk("outline", Ld.outline, st.outline);
    mk("foot", FC([]), st.foot); mk("acc", FC([]), st.acc); mk("routeCase", FC([]), st.routeCase); mk("route", FC([]), st.route);
    const pt = (p, z) => map.project([p[0], p[1]], z);
    const api = {
      kind: "leaflet", map,
      marker(elm, p, anchor) { const w = h("div", "mcm-lfw a-" + (anchor || "center")); w.appendChild(elm);
        const m = Lf.marker([p[0], p[1]], { icon: Lf.divIcon({ className: "mcm-lfi", html: w, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(map);
        Lf.DomEvent.disableClickPropagation(w);
        return { el: elm, set: q => m.setLatLng([q[0], q[1]]), remove: () => m.remove() }; },
      geo(name, fc) { if (name === "route") { G.routeCase.clearLayers().addData(fc); G.route.clearLayers().addData(fc); } else if (G[name]) G[name].clearLayers().addData(fc); },
      fit(points, pad, maxZoom, dur) { if (!points.length) return; const bb = C().bboxOf(points);
        map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { paddingTopLeft: [pad.left, pad.top], paddingBottomRight: [pad.right, pad.bottom], maxZoom: Math.min(maxZoom || 18, 19), animate: dur !== 0 }); },
      center(p, pad, zoom, dur) { const z = zoom === undefined ? map.getZoom() : zoom, c = pt(p, z).add([(pad.right - pad.left) / 2, (pad.bottom - pad.top) / 2]);
        map.setView(map.unproject(c, z), z, { animate: dur !== 0 }); },
      zoom: () => map.getZoom(), bearing: () => 0,
      on(ev, fn) { map.on(ev === "dragstart" ? "dragstart" : ev, fn); },
      palette(p) { Object.assign(pal, p); el.style.background = p.bg; G.bg.setStyle(st.bg); G.walkCase.setStyle(st.walkCase); G.walk.setStyle(st.walk); G.lands.setStyle(st.lands);
        G.outline.setStyle(st.outline); G.foot.setStyle(st.foot); G.acc.setStyle(st.acc); G.routeCase.setStyle(st.routeCase); G.route.setStyle(st.route); },
      resize: () => map.invalidateSize(), destroy: () => map.remove(), usingFallback: () => true,
    };
    return Promise.resolve(api);
  }

  // ------------------------------------------------------------------ DOM shell
  function buildShell() {
    let host = CFG.container, overlay = false;
    if (!host) { host = D.body; overlay = true; }
    const el = h("div", "mcm" + (overlay ? " mcm-overlay" : ""));
    el.setAttribute("role", overlay ? "dialog" : "region"); el.setAttribute("aria-label", "Park map"); el.hidden = true;
    el.innerHTML = `
      <div class="mcm-map" aria-label="Map"></div>
      <div class="mcm-loading" hidden><span></span></div>
      <div class="mcm-top">
        <div class="mcm-row">
          <button type="button" class="mcm-park mcm-glass" aria-haspopup="true" aria-expanded="false"><span class="mcm-park-name"></span><small class="mcm-sum"></small>${IC.chev}</button>
          <button type="button" id="mapClose" class="mcm-close mcm-glass" aria-label="Close map">${IC.close}</button>
        </div>
        <div class="mcm-parkmenu mcm-glass" hidden role="menu"></div>
        <div class="mcm-chips" role="tablist" aria-label="Show on map">${LENSES.map(([k, t]) => `<button type="button" role="tab" class="mcm-chip mcm-glass" data-lens="${k}" aria-selected="false">${t}</button>`).join("")}</div>
      </div>
      <button type="button" class="mcm-where mcm-glass" hidden></button>
      <div class="mcm-fabs">
        <button type="button" class="mcm-fab mcm-glass" data-act="follow" aria-label="Show my location">${IC.locate}</button>
        <button type="button" class="mcm-fab mcm-glass" data-act="opts" aria-label="Walking options" aria-expanded="false">${IC.opts}</button>
      </div>
      <div class="mcm-opts mcm-glass" hidden>
        <label><input type="checkbox" data-pref="stepFree"> ${IC.access}<span><b>Step-free routes</b><small>Avoid stairs</small></span></label>
        <label><input type="checkbox" data-pref="shade"> ${IC.shade}<span><b>Prefer covered paths</b><small>Shade or rain cover when the detour is small. Covered-path data is incomplete.</small></span></label>
      </div>
      <div class="mcm-attr"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a><span class="mcm-attr-tiles"> · <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a></span></div>
      <section class="mcm-sheet" data-h="half" aria-label="Map list">
        <div class="mcm-grab" role="button" tabindex="0" aria-label="Resize panel"><i></i></div>
        <div class="mcm-sheet-body"></div>
      </section>
      <div class="mcm-toast" role="status" aria-live="polite"></div>`;
    host.appendChild(el);
    S.el = el;
    const q = s => el.querySelector(s);
    S.ui = { map: q(".mcm-map"), loading: q(".mcm-loading"), park: q(".mcm-park"), parkName: q(".mcm-park-name"), sum: q(".mcm-sum"), menu: q(".mcm-parkmenu"),
      chips: q(".mcm-chips"), where: q(".mcm-where"), fabs: q(".mcm-fabs"), follow: q('[data-act="follow"]'), optsBtn: q('[data-act="opts"]'), opts: q(".mcm-opts"),
      attr: q(".mcm-attr"), sheet: q(".mcm-sheet"), grab: q(".mcm-grab"), body: q(".mcm-sheet-body"), toast: q(".mcm-toast"), top: q(".mcm-top") };
    wireShell();
  }
  function wireShell() {
    const U = S.ui;
    U.park.addEventListener("click", () => { const open = U.menu.hidden; U.menu.hidden = !open; U.park.setAttribute("aria-expanded", String(open)); if (open) renderParkMenu(); });
    S.el.querySelector(".mcm-close").addEventListener("click", () => api.close());
    U.chips.addEventListener("click", e => { const b = e.target.closest(".mcm-chip"); if (b) setLens(b.dataset.lens); });
    U.where.addEventListener("click", () => { const l = S.me && S.park && C().landAt(S.park, [S.me.lat, S.me.lon]); if (l && l.land && S.engine) S.engine.fit(l.land.ring, pad(), 18); });
    U.follow.addEventListener("click", onFollowTap);
    U.optsBtn.addEventListener("click", () => { U.opts.hidden = !U.opts.hidden; U.optsBtn.setAttribute("aria-expanded", String(!U.opts.hidden)); syncOpts(); });
    U.opts.addEventListener("change", e => { const k = e.target.dataset.pref; if (!k) return; S.prefs[k] = e.target.checked; savePrefs(); S.F = null; recompute(true); });
    D.addEventListener("keydown", e => { if (!S.open || e.key !== "Escape" || CFG.container) return; if (!api.escape()) api.close(); });
    setupSheetDrag();
    root.addEventListener("resize", () => { if (S.open) { setSheet(S.sheetH, true); S.engine && S.engine.resize(); } });
    // theme: follow the host's data-theme attribute and the OS setting
    const re = () => { if (S.engine && S.open) S.engine.palette(palette()); };
    try { root.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", re); } catch (e) { /* old Safari */ }
    new MutationObserver(re).observe(D.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-sun"] });
  }
  function syncOpts() { S.ui.opts.querySelectorAll("input[data-pref]").forEach(i => { i.checked = !!S.prefs[i.dataset.pref]; }); S.ui.optsBtn.classList.toggle("on", !!(S.prefs.stepFree || S.prefs.shade)); }
  function renderParkMenu() {
    const P = C().PARKS;
    S.ui.menu.innerHTML = Object.keys(P).map(k => `<button type="button" role="menuitem" data-k="${k}" class="${k === S.key ? "on" : ""}">${esc(P[k].name)}</button>`).join("");
    S.ui.menu.querySelectorAll("button").forEach(b => b.onclick = () => { S.ui.menu.hidden = true; S.ui.park.setAttribute("aria-expanded", "false"); if (b.dataset.k !== S.key) { api.open(b.dataset.k); if (CFG.onParkChange) CFG.onParkChange(b.dataset.k); } });
  }
  function toast(msg, ms) { const t = S.ui.toast; t.textContent = msg; t.classList.add("on"); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove("on"), ms || 2600); }

  // ------------------------------------------------------------------ bottom sheet: peek / half / full (+ detail content)
  function heights() {
    const H = S.el.clientHeight || root.innerHeight;
    return { peek: Math.min(132, Math.round(H * 0.2)), half: Math.max(280, Math.round(H * 0.44)), full: Math.round(H * 0.9), H };
  }
  function setSheet(name, instant) {
    const hs = heights(), px = hs[name] || hs.half, sh = S.ui.sheet;
    S.sheetH = name; sh.dataset.h = name;
    sh.style.height = hs.full + "px";
    sh.style.transition = instant ? "none" : "";
    sh.style.transform = `translateY(${hs.full - px}px)`;
    S.ui.fabs.style.bottom = (Math.min(px, hs.half) + 10) + "px";
    S.ui.attr.style.bottom = (Math.min(px, hs.half) + 4) + "px";
    S.ui.where.style.bottom = (Math.min(px, hs.half) + 24) + "px";
    S.el.classList.toggle("mcm-dim", name === "full");
  }
  const sheetPx = () => { const hs = heights(); return Math.min(hs[S.sheetH] || hs.half, hs.half); };
  const pad = () => ({ top: (S.ui.top.offsetHeight || 120) + 24, bottom: sheetPx() + 64, left: 64, right: 72 });
  function setupSheetDrag() {
    const sh = S.ui.sheet; let st = null;
    const down = e => {
      if (e.button > 0) return;
      const inCards = e.target.closest(".mcm-cards"), body = S.ui.body;
      if (e.target.closest("button,input,a,label") && !e.target.closest(".mcm-grab")) { /* taps on controls */ }
      if (S.sheetH === "full" && body.scrollTop > 0 && !e.target.closest(".mcm-grab,.mcm-sh")) return;
      st = { y: e.clientY, x: e.clientX, t: performance.now(), base: heights()[S.sheetH], moved: false, inCards, id: e.pointerId };
    };
    const move = e => {
      if (!st || e.pointerId !== st.id) return;
      const dy = e.clientY - st.y, dx = e.clientX - st.x;
      if (!st.moved) { if (Math.abs(dy) < 8 || Math.abs(dx) > Math.abs(dy)) { if (Math.abs(dx) > 10) st = null; return; }
        if (S.sheetH === "full" && dy < 0 && !e.target.closest(".mcm-grab,.mcm-sh")) { st = null; return; }
        st.moved = true; try { sh.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } }
      const hs = heights(), px = Math.max(hs.peek - 20, Math.min(hs.full, st.base - dy));
      sh.style.transition = "none"; sh.style.transform = `translateY(${hs.full - px}px)`; st.px = px; e.preventDefault();
    };
    const up = e => {
      if (!st || e.pointerId !== st.id) return;
      const s = st; st = null; if (!s.moved) return;
      const hs = heights(), v = (s.base - s.px) / Math.max(1, performance.now() - s.t);   // px/ms, + means downward
      let target = ["peek", "half", "full"].map(n => [n, Math.abs(hs[n] - s.px)]).sort((a, b) => a[1] - b[1])[0][0];
      if (v > 0.6) target = s.base >= hs.full - 2 ? "half" : "peek"; else if (v < -0.6) target = s.base <= hs.peek + 2 ? "half" : "full";
      setSheet(target); S.lastInteract = Date.now();
      const blk = ev => { ev.stopPropagation(); ev.preventDefault(); };          // a drag is not a tap
      sh.addEventListener("click", blk, true); setTimeout(() => sh.removeEventListener("click", blk, true), 80);
    };
    sh.addEventListener("pointerdown", down); sh.addEventListener("pointermove", move, { passive: false });
    sh.addEventListener("pointerup", up); sh.addEventListener("pointercancel", () => { if (st && st.moved) setSheet(S.sheetH); st = null; });
    S.ui.grab.addEventListener("click", () => setSheet(S.sheetH === "peek" ? "half" : S.sheetH === "half" ? "full" : "half"));
    S.ui.grab.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); S.ui.grab.click(); } });
  }

  // ------------------------------------------------------------------ location, follow, compass
  function startLocate() {
    if (CFG.onLocate) { try { CFG.onLocate(); } catch (e) { /* host */ } return; }
    if (S.watchId !== null || !root.navigator || !navigator.geolocation) return;
    S.watchId = navigator.geolocation.watchPosition(p => setPos({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, at: p.timestamp || Date.now() }),
      err => { if (err.code === 1) { S.locDenied = true; toast("Location is off, so routes start at the park entrance."); } stopLocate(); updateWhere(); },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 25000 });
  }
  function stopLocate() { if (S.watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(S.watchId); S.watchId = null; }
  function setPos(pos) {
    const prev = S.me; S.me = pos;
    if (!S.park) return;
    drawMe();
    const moved = !S.Fpos || C().metres(S.Fpos, [pos.lat, pos.lon]) >= 10, wasMine = !!S.Fmine;
    if (moved) recompute(!prev || C().metres([prev.lat, prev.lon], [pos.lat, pos.lon]) >= 25 || now() - S.rankAt > 30e3);
    // the first fix inside the park: pick the best next ride and draw its route, as if the map had opened here
    if (!wasMine && S.Fmine && S.ready && !S.sel && !S.detail) recompute(true, true);
    if (S.follow && S.engine) S.engine.center([pos.lat, pos.lon], pad(), Math.max(S.engine.zoom(), 17), 400);
    updateWhere();
  }
  function onFollowTap() {
    S.lastInteract = Date.now();
    if (!S.me) { startLocate(); S.follow = 1; syncFollow(); toast("Finding you…"); return; }
    if (S.follow === 0) S.follow = 1;
    else if (S.follow === 1) {
      const DOE = root.DeviceOrientationEvent;
      if (DOE && typeof DOE.requestPermission === "function") {        // iOS: must be asked from this tap
        DOE.requestPermission().then(r => { if (r === "granted") { startCompass(); S.follow = 2; } else toast("Compass permission was declined."); syncFollow(); }).catch(() => toast("Compass isn’t available."));
        return;
      }
      startCompass(); S.follow = 2;
    } else S.follow = 1;
    syncFollow();
    if (S.engine && S.me) S.engine.center([S.me.lat, S.me.lon], pad(), Math.max(S.engine.zoom(), 17));
  }
  function syncFollow() {
    const b = S.ui.follow; b.innerHTML = S.follow === 2 ? IC.compass : S.follow === 1 ? IC.follow : IC.locate;
    b.classList.toggle("on", S.follow > 0);
    b.setAttribute("aria-label", S.follow === 2 ? "Heading up: tap for north up" : S.follow === 1 ? "Following you: tap to turn the map with your phone" : "Show my location");
    if (S.engine && S.engine.kind === "maplibre" && S.follow !== 2 && S.engine.bearing()) S.engine.bearing(0);
  }
  function startCompass() {
    if (S.compassOn) return; S.compassOn = true;
    const on = e => {
      let hd = null;
      if (typeof e.webkitCompassHeading === "number") { hd = e.webkitCompassHeading; S.headAcc = e.webkitCompassAccuracy; }
      else if (e.absolute && typeof e.alpha === "number") hd = (360 - e.alpha) % 360;
      if (hd === null) return;
      if (S.heading !== null) { let d = ((hd - S.heading + 540) % 360) - 180; hd = (S.heading + d * 0.3 + 360) % 360; }   // smooth
      S.heading = hd; drawMe();
      if (S.follow === 2 && S.engine && S.engine.kind === "maplibre" && Math.abs(((S.engine.bearing() - hd + 540) % 360) - 180) > 4) S.engine.map.setBearing(hd);
    };
    root.addEventListener("deviceorientationabsolute", on); root.addEventListener("deviceorientation", on);
    S.compassOff = () => { root.removeEventListener("deviceorientationabsolute", on); root.removeEventListener("deviceorientation", on); S.compassOn = false; };
  }
  function drawMe() {
    if (!S.engine || !S.me) return;
    const p = [S.me.lat, S.me.lon];
    if (!S.markers.me) {
      const e = h("div", "mcm-me", `<svg class="mcm-cone" viewBox="0 0 80 80"><defs><radialGradient id="mcmg" cx="50%" cy="100%" r="100%"><stop offset="0" stop-color="currentColor" stop-opacity=".55"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs><path d="M40 40 L22 4 A40 40 0 0 1 58 4 Z" fill="url(#mcmg)"/></svg><i></i>`);
      e.setAttribute("aria-label", "You are here");
      S.markers.me = S.engine.marker(e, p, "center");
    } else S.markers.me.set(p);
    const cone = S.markers.me.el.querySelector(".mcm-cone");
    if (S.heading === null) cone.style.display = "none";
    else { const w = Math.max(30, Math.min(100, (S.headAcc > 0 ? S.headAcc * 2 : 50))) / 50;   // wider cone when the compass is unsure
      cone.style.display = ""; cone.style.transform = `rotate(${S.heading - (S.engine.bearing() || 0)}deg) scaleX(${w})`; }
    S.engine.geo("acc", accFC(S.me));
  }
  // where routes start: you (inside or near the park) or the park entrance
  function origin() {
    const P = S.park;
    if (S.me && Date.now() - S.me.at < 20 * 60e3) {
      const p = [S.me.lat, S.me.lon], d = C().distanceToPark(P, p);
      if (d < 250) return { p, mine: true };
      return { p: P.entry, mine: false, away: d };
    }
    return { p: P.entry, mine: false };
  }
  function updateWhere() {
    const U = S.ui; if (!S.park) return;
    const o = origin(); let txt;
    if (o.mine) { const l = C().landAt(S.park, o.p); txt = l ? `You’re in ${l.name}` : `You’re at ${S.park.name}`; }
    else if (o.away) txt = `You’re ${(o.away / 1609).toFixed(1)} mi from ${S.park.name} · routes from the entrance`;
    else txt = S.watchId !== null && !S.me ? "Finding you…" : "Routes start at the park entrance";
    U.where.hidden = false; U.where.textContent = txt; U.where.classList.toggle("mine", !!o.mine);
  }

  // ------------------------------------------------------------------ items per lens
  function ensureField() {
    const o = origin();
    if (!S.F || S.F.park !== S.park || !S.Fpos || C().metres(S.Fpos, o.p) >= 10) {
      const t = performance.now();
      S.F = C().field(S.park, o.p, { stepFree: S.prefs.stepFree, shade: S.prefs.shade }); S.Fpos = o.p; S.Fmine = o.mine;
      S.metrics.fieldMs = +(performance.now() - t).toFixed(1);
    }
    return S.F;
  }
  function buildItems() {
    const P = S.park, live = liveOf(), F = ensureField(), t = now(), lens = S.lens, M = C();
    let items = [];
    if (lens === "rides" || lens === "short") {
      const adjust = CFG.rideAdjust ? (r, wm) => safe(() => CFG.rideAdjust(S.key, r, wm)) : null;
      const ranked = M.rankRides(P, live.rides, F, { maxWait: lens === "short" ? 20 : undefined, adjust });
      items = ranked.map((x, i) => ({ kind: "ride", id: x.ride.id, name: x.ride.name, r: x.ride, walk: x.walk, exp: x.expWait, best: i === 0 }));
      if (lens === "rides") {   // then the rest (down, closed, no wait) so the full list is complete
        const seen = new Set(items.map(x => x.id));
        live.rides.filter(r => !seen.has(r.id) && P.ents[r.id] && P.ents[r.id].type === "A").sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))
          .forEach(r => items.push({ kind: "ride", id: r.id, name: r.name, r, walk: M.distTo(F, r.id) }));
      }
    } else if (lens === "wc" || lens === "water" || lens === "aid") {
      const kinds = lens === "aid" ? ["aid", "baby", "aed"] : [lens];
      kinds.forEach(k => M.nearestPois(F, k).forEach((x, i) => items.push({ kind: "poi", id: x.poi.id, poiKind: k, name: poiName(x.poi), poi: x.poi, walk: x, rankInKind: i })));
      if (lens === "aid") items.sort((a, b) => (a.poiKind === "aed") - (b.poiKind === "aed") || a.walk.metres - b.walk.metres);
    } else if (lens === "shows") {
      items = M.upcomingShows(P, live.shows, F, t, 14).map(x => ({ kind: "show", id: x.show.id, name: x.show.name, s: x, walk: x.walk }));
    } else if (lens === "food") {
      const byId = {}; (live.dining || []).forEach(d => { byId[d.id] = d; });
      items = Object.values(P.ents).filter(e => e.type === "R").map(e => ({ kind: "food", id: e.id, name: (byId[e.id] || {}).name || e.name, d: byId[e.id] || null, walk: M.distTo(F, e.id) }))
        .filter(x => x.walk).sort((a, b) => (foodOpen(b) - foodOpen(a)) || a.walk.metres - b.walk.metres);
    }
    S.items = items; S.rankAt = t;
    return items;
  }
  const order = r => r.status === "OPERATING" ? 0 : r.status === "DOWN" ? 1 : 2;
  const foodOpen = x => x.d ? (x.d.status === "OPERATING" ? 1 : 0) : 0.5;
  function poiName(p) {
    const k = p.kind, info = typeof p.info === "string" ? p.info : "", land = C().landAt(S.park, p.p);
    const where = land && land.name !== S.park.name ? land.name : "";
    if (k === "wc") return where ? `Restroom · ${where}` : "Restroom";
    if (k === "water") return where ? `Water fountain · ${where}` : "Water fountain";
    if (k === "aed") return where ? `AED (defibrillator) · ${where}` : "AED (defibrillator)";
    return info || C().POI_KINDS[k] || k;
  }

  // ------------------------------------------------------------------ pins
  function clearLensMarkers() { S.markers.lens.forEach(m => m.remove()); S.markers.lens = []; }
  function rideState(r) {
    if (!r) return { cls: "off", txt: "", label: "no live data" };
    if (r.status === "DOWN") return { cls: "down", txt: "!", label: "temporarily down" + downFor(r) };
    if (r.status !== "OPERATING") return { cls: "off", txt: "", label: r.status === "REFURBISHMENT" ? "closed for refurbishment" : "closed" };
    if (typeof r.wait !== "number") return { cls: "open", txt: IC.ride, label: "open, no wait posted" };
    return { cls: "w-" + band(r.wait), txt: `${r.wait}<small>m</small>`, label: `${r.wait} minute wait` };
  }
  function downFor(r) {
    const since = r.upd && now() - r.upd < 12 * 3600e3 ? r.upd : S.downSeen[r.id];
    if (!since) return ""; const m = Math.round((now() - since) / 60e3);
    return m < 1 ? "" : m < 60 ? ` for ${m} min` : ` for ${Math.floor(m / 60)} h ${m % 60} min`;
  }
  function drawRidePins() {
    Object.values(S.markers.ride).forEach(m => m.remove()); S.markers.ride = {};
    const live = liveOf(), byId = {}; (live.rides || []).forEach(r => { byId[r.id] = r; });
    for (const e of Object.values(S.park.ents)) {
      if (e.type !== "A") continue;
      const r = byId[e.id];
      if (!r && (live.rides || []).length) continue;      // landmarks without live data (e.g. the castle) get no ride pin
      const st = rideState(r), ll = r && r.status === "OPERATING" ? C().llState(r) : null;
      const root_ = h("div", `mcm-pin ${st.cls}`);
      root_.innerHTML = `<button type="button" class="mcm-pin-in" aria-label="${esc(e.name)}: ${esc(st.label)}${ll ? ll.kind === "multi" ? ", Lightning Lane available" : ", Single Pass available" : ""}">`
        + `<b>${st.txt}</b>${ll ? `<span class="mcm-badge ${ll.kind}">${ll.kind === "multi" ? IC.bolt : "$"}</span>` : ""}<span class="mcm-lbl">${esc(C().shortName(e.name))}${st.cls === "down" ? " · down" : ""}</span></button>`;
      root_.dataset.id = e.id; root_.dataset.prio = st.cls === "down" ? 80 : st.cls === "off" ? 5 : 50 + (r && r.wait ? r.wait / 10 : 0);
      root_.querySelector("button").addEventListener("click", ev => { ev.stopPropagation(); pinTap(e.id); });
      S.markers.ride[e.id] = S.engine.marker(root_, e.p, "bottom");
    }
  }
  function drawLensPins() {
    clearLensMarkers();
    const lens = S.lens, add = (el, p, anchor, id) => { if (id) { el.dataset.id = id; el.addEventListener("click", ev => { ev.stopPropagation(); pinTap(id); }); } S.markers.lens.push(S.engine.marker(el, p, anchor || "center")); return el; };
    const ctx = !(lens === "rides" || lens === "short");
    Object.values(S.markers.ride).forEach(m => { const r = (liveOf().rides || []).find(x => x.id === m.el.dataset.id);
      m.el.classList.toggle("ctx", ctx || (lens === "short" && !(r && r.status === "OPERATING" && typeof r.wait === "number" && r.wait <= 20))); });
    if (lens === "wc" || lens === "water" || lens === "aid") {
      S.items.forEach(it => {
        const k = it.poiKind, near = it.rankInKind < 3, f = k === "wc" ? C().wcFlags(it.poi) : {};
        const cls = k === "wc" ? "mcm-poi wc" : k === "water" ? "mcm-poi water" : k === "aed" ? "mcm-poi aed" : "mcm-poi aid";
        const icon = k === "wc" ? IC.wc : k === "water" ? IC.drop : k === "aed" ? "AED" : IC.plus;
        const e = h("button", `${cls}${near && k !== "aed" ? " near" : ""}${f.companion || f.changing ? " fam" : ""}`, `${icon}${near && k !== "aed" ? `<span>${it.walk.minutes} min</span>` : ""}`);
        e.type = "button"; e.setAttribute("aria-label", `${it.name}: ${it.walk.minutes} minute walk`); e.dataset.prio = near ? 92 - it.rankInKind : 20;
        add(e, it.poi.p, "center", it.id);
      });
    } else if (lens === "shows") {
      S.items.forEach(it => {
        const ent = S.park.ents[it.id]; if (!ent) return;
        const soon = it.s.inMin <= 60, kind = it.s.show.kind;
        const icon = /meet/i.test(it.name) ? IC.star : kind === "fire" || kind === "parade" ? IC.spark : IC.note;
        const e = h("div", "mcm-pin show", `<button type="button" class="mcm-pin-in" aria-label="${esc(it.name)} at ${clock(it.s.t)}"><b class="${soon ? "soon" : ""}"><i>${icon}</i>${it.s.inMin <= 0 ? "now" : soon ? "in " + it.s.inMin + "m" : clock(it.s.t).replace(/ [AP]M/, "")}</b><span class="mcm-lbl">${esc(C().shortName(it.name))}</span></button>`);
        e.dataset.prio = soon ? 94 : 60 - it.s.inMin / 60;
        e.querySelector("button").addEventListener("click", ev => { ev.stopPropagation(); pinTap(it.id); });
        e.dataset.id = it.id; S.markers.lens.push(S.engine.marker(e, ent.p, "bottom"));
      });
    } else if (lens === "food") {
      S.items.forEach((it, i) => {
        const ent = S.park.ents[it.id], av = it.d && it.d.avail ? it.d.avail[2] : undefined, open = it.d && it.d.status === "OPERATING";
        const e = h("div", `mcm-pin food${it.d && !open ? " closed" : ""}`, `<button type="button" class="mcm-pin-in" aria-label="${esc(it.name)}${open ? ", open" : ""}"><b>${IC.fork}${typeof av === "number" ? `<span>${av}m</span>` : ""}</b><span class="mcm-lbl">${esc(C().shortName(it.name))}</span></button>`);
        e.dataset.prio = 70 - i / 10; e.dataset.id = it.id;
        e.querySelector("button").addEventListener("click", ev => { ev.stopPropagation(); pinTap(it.id); });
        S.markers.lens.push(S.engine.marker(e, ent.p, "bottom"));
      });
    }
    if (lens === "rides" || lens === "short") {     // quiet context: the nearest restroom only
      const w = C().nearestPois(ensureField(), "wc", 1)[0];
      if (w) { const e = h("button", "mcm-poi wc near quiet", `${IC.wc}<span>${w.minutes} min</span>`); e.type = "button"; e.setAttribute("aria-label", `Nearest restroom: ${w.minutes} minute walk`);
        e.dataset.prio = 30; e.addEventListener("click", ev => { ev.stopPropagation(); setLens("wc"); }); S.markers.lens.push(S.engine.marker(e, w.poi.p, "center")); }
    }
    markSelected();
  }
  function drawLandLabels() {
    S.markers.land.forEach(m => m.remove()); S.markers.land = [];
    for (const l of S.park.lands) {
      const groups = {};
      if (l.anchors.length) l.anchors.forEach(a => { const n = a.name.replace(/^World Showcase · /, ""); (groups[n] = groups[n] || []).push(a.p); });
      const list = l.anchors.length ? Object.keys(groups).map(n => ({ n, p: [groups[n].reduce((s, p) => s + p[0], 0) / groups[n].length, groups[n].reduce((s, p) => s + p[1], 0) / groups[n].length], sub: /World Showcase/.test(l.name) }))
        : [{ n: l.name, p: l.label }];
      if (l.anchors.length && /World Showcase/.test(l.name)) list.push({ n: "World Showcase", p: l.label, big: true });
      list.forEach(x => {
        const e = h("div", "mcm-land" + (x.sub ? " sub" : ""), esc(x.n.replace(", U.S.A.", " U.S.A.").replace("Construction area (former DinoLand U.S.A.)", "Construction area")));
        e.style.color = l.hue; e.dataset.prio = x.sub ? 3 : 6; e.setAttribute("aria-hidden", "true");
        S.markers.land.push(S.engine.marker(e, x.p, "center"));
      });
    }
  }
  // Decluttering: pins in priority order; a pin that would overlap one already placed collapses to a dot. Labels after.
  function declutter() {
    if (!S.engine) return;
    const z = S.engine.zoom(), taken = [], padPx = 2;
    const hit = (a) => taken.some(b => a.left - padPx < b.right && a.right + padPx > b.left && a.top - padPx < b.bottom && a.bottom + padPx > b.top);
    if (S.markers.eta && S.markers.eta.el.isConnected) taken.push(S.markers.eta.el.getBoundingClientRect());   // the walking-time chip wins
    const pins = Object.values(S.markers.ride).map(m => m.el).concat(S.markers.lens.map(m => m.el)).filter(e => e.isConnected);
    const prio = e => e.classList.contains("sel") ? 100 : e.classList.contains("best") ? 90 : +e.dataset.prio || 0;
    pins.sort((a, b) => prio(b) - prio(a));
    pins.forEach(e => {
      const pill = e.querySelector("b") || e; e.classList.remove("mini");
      if (e.classList.contains("ctx")) { e.classList.add("mini"); return; }
      const r = pill.getBoundingClientRect(); if (!r.width) return;
      if (prio(e) < 95 && hit(r)) { e.classList.add("mini"); return; }
      taken.push(r);
    });
    // labels: only where they fit, never over a pin; names from zoom 16.2 (selected always)
    const lbls = pins.filter(e => !e.classList.contains("mini")).map(e => [e.querySelector(".mcm-lbl"), prio(e)]).filter(x => x[0]);
    lbls.forEach(([l]) => l.classList.remove("hide"));
    lbls.forEach(([l, p]) => { if (p < 95 && (z < 16.2 || hit(l.getBoundingClientRect()))) l.classList.add("hide"); else taken.push(l.getBoundingClientRect()); });
    S.markers.land.forEach(m => { const e = m.el; e.classList.remove("hide"); const r = e.getBoundingClientRect();
      if ((e.classList.contains("sub") && z < 16.4) || z < 14.8 || hit(r)) e.classList.add("hide"); else taken.push(r); });
  }
  function markSelected() {
    const all = Object.values(S.markers.ride).concat(S.markers.lens);
    all.forEach(m => { m.el.classList.toggle("sel", m.el.dataset.id === S.sel); m.el.classList.toggle("best", !S.sel && S.items[0] && S.items[0].best && m.el.dataset.id === S.items[0].id && (S.lens === "rides" || S.lens === "short")); });
  }

  // ------------------------------------------------------------------ selection, route, camera
  function pinTap(id) {
    S.lastInteract = Date.now();
    if (S.sel === id && S.sheetH !== "full") return openDetail(id);
    if (!S.items.some(x => x.id === id) && S.park.ents[id] && S.park.ents[id].type === "A" && S.lens !== "rides") setLens("rides", true);
    select(id, "pin");
  }
  function targetOf(id) { const it = S.items.find(x => x.id === id); if (it && it.poi) return it.poi; return S.park.ents[id] ? id : null; }
  function select(id, src) {
    if (!id) return;
    S.sel = id; markSelected();
    S.ui.body.querySelectorAll("[data-id]").forEach(c => c.classList.toggle("on", c.dataset.id === id));
    const r = drawRoute(id);
    S.engine && S.engine.geo("foot", footFC(S.park, id));
    if (src !== "card") { const c = S.ui.body.querySelector(`.mcm-cards [data-id="${CSS.escape(id)}"]`); if (c) { S.progScroll = Date.now(); c.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); } }
    if (S.engine && src !== "silent") {
      const tgt = targetOf(id), p = typeof tgt === "string" ? S.park.ents[tgt].p : tgt && tgt.p;
      const pts = (r && r.line ? r.line : []).concat(p ? [p] : []);
      if (S.follow) S.follow = 0, syncFollow();
      if (pts.length) S.engine.fit(pts, pad(), 17.7);
    }
    setTimeout(declutter, 480);
    if (CFG.onSelect) try { CFG.onSelect(id); } catch (e) { /* host error */ }
  }
  function drawRoute(id) {
    if (S.markers.eta) { S.markers.eta.remove(); S.markers.eta = null; }
    const tgt = id && targetOf(id);
    if (!tgt || !S.engine) { S.engine && S.engine.geo("route", FC([])); S.route = null; return null; }
    const t = performance.now(), r = C().pathTo(ensureField(), tgt); S.metrics.routeMs = +(performance.now() - t).toFixed(1);
    S.route = r;
    if (!r) { S.engine.geo("route", FC([])); return null; }
    S.engine.geo("route", lineFC(r.line));
    const mid = C().midpoint(r.line), e = h("div", "mcm-eta", `${IC.walk}<span>${r.minutes} min · ${r.metres < 1000 ? Math.round(r.metres / 10) * 10 + " m" : (r.metres / 1000).toFixed(1) + " km"}${r.train.length ? " incl. train" : ""}${r.straight ? " (est.)" : ""}</span>`);
    S.markers.eta = S.engine.marker(e, mid.p, mid.horiz ? "top" : "left", mid.horiz ? [0, 12] : [14, 0]);
    return r;
  }

  // ------------------------------------------------------------------ sheet content
  const walkTag = w => w ? `<span class="mcm-tag">${IC.walk}${w.minutes} min${w.trainMin ? " + train" : ""}</span>` : "";
  function img(src, cls) { return src ? `<img class="${cls || ""}" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""; }
  function info(it) {
    const fn = it.kind === "food" ? CFG.getRestaurantInfo : CFG.getRideInfo;
    if (!fn) return null;
    try { const v = fn(it.id, it.name); return v && typeof v.then !== "function" ? v : null; } catch (e) { return null; }
  }
  function waitTag(r) {
    const st = rideState(r);
    if (st.cls === "down") return `<span class="mcm-tag dn">Down${esc(downFor(r))}</span>`;
    if (st.cls === "off") return `<span class="mcm-tag">${r && r.status === "REFURBISHMENT" ? "Refurbishment" : "Closed"}</span>`;
    if (typeof r.wait !== "number") return `<span class="mcm-tag open">Open</span>`;
    return `<span class="mcm-tag ${st.cls}">${r.wait} min wait</span>`;
  }
  function llTag(r) { const l = r && r.status === "OPERATING" ? C().llState(r) : null; if (!l) return "";
    return `<span class="mcm-tag ll">${l.kind === "multi" ? IC.bolt : "$"}${l.t ? clock(l.t) : "LL"}${l.price ? " · " + esc(l.price) : ""}</span>`; }
  function rideMetaHtml(it) {
    if (it.kind !== "ride" || !CFG.rideMeta) return "";
    const m = safe(() => CFG.rideMeta(S.key, it.r)); if (!m) return "";
    const bits = [];
    if (m.vs && Math.abs(m.vs.delta) >= 5) bits.push(`<span class="mcm-vs ${m.vs.delta < 0 ? "better" : "worse"}">${m.vs.delta < 0 ? "−" : "+"}${Math.abs(m.vs.delta)} vs usual</span>`);
    if (m.trend === "up" || m.trend === "down") bits.push(`<span class="mcm-trend t-${m.trend}" aria-label="${m.trend === "up" ? "rising" : "falling"}">${m.trend === "up" ? IC.up : IC.dn}${m.trend === "up" ? "Rising" : "Falling"}</span>`);
    if (m.best) bits.push(`<span class="mcm-best">${IC.clock}${esc(m.best)}</span>`);
    return bits.length ? `<span class="mcm-meta">${bits.join("")}</span>` : "";
  }
  function cardHtml(it) {
    const inf = info(it) || {}, sub = it.kind === "ride" && it.r.status === "OPERATING" && typeof it.r.wait === "number" && it.walk ? `${it.best ? "Best next · " : ""}on the ride in ~${it.walk.minutes + Math.round(it.exp === undefined ? it.r.wait : it.exp)} min` : "";
    let tags = "";
    if (it.kind === "ride") tags = waitTag(it.r) + walkTag(it.walk) + llTag(it.r);
    else if (it.kind === "food") { const av = it.d && it.d.avail ? it.d.avail[2] : undefined;
      tags = (it.d ? `<span class="mcm-tag ${it.d.status === "OPERATING" ? "open" : ""}">${it.d.status === "OPERATING" ? "Open" : "Closed"}</span>` : "") + (typeof av === "number" ? `<span class="mcm-tag">${av} min walk-up</span>` : "") + walkTag(it.walk); }
    const lbl = it.kind === "ride" ? `${it.name}: ${rideState(it.r).label}${it.walk ? `, ${it.walk.minutes} minute walk` : ""}` : it.name;
    return `<button type="button" class="mcm-card${it.best ? " best" : ""}" data-id="${esc(it.id)}" aria-label="${esc(lbl)}">${inf.img ? img(inf.img) : `<span class="mcm-noimg">${it.kind === "food" ? IC.fork : IC.ride}</span>`}<span class="mcm-tx"><b>${esc(it.name)}</b><span class="mcm-tags">${tags}</span>${sub ? `<span class="mcm-sub">${sub}</span>` : ""}${rideMetaHtml(it)}</span></button>`;
  }
  function rowHtml(it) {
    let ic = "", tx = "", right = it.walk ? `${it.walk.minutes} min` : "";
    if (it.kind === "ride") { const st = rideState(it.r); ic = `<span class="mcm-ic ${st.cls}">${st.cls === "down" ? "!" : st.cls === "off" ? "–" : typeof it.r.wait === "number" ? it.r.wait : IC.ride}</span>`;
      tx = `${waitTag(it.r).replace("mcm-tag", "mcm-tag sm")} ${it.walk ? `${it.walk.minutes} min walk` : ""}${llTag(it.r) ? " · " + llTag(it.r) : ""}`; right = ""; }
    else if (it.kind === "poi") { const k = it.poiKind, f = k === "wc" ? C().wcFlags(it.poi) : {};
      ic = `<span class="mcm-ic ${k}">${k === "wc" ? IC.wc : k === "water" ? IC.drop : k === "aed" ? "AED" : IC.plus}</span>`;
      tx = [Math.round(it.walk.metres / 10) * 10 + " m", f.companion ? "companion/unisex" : "", f.changing ? "changing table" : "", f.wheelchair ? "wheelchair accessible" : ""].filter(Boolean).join(" · "); }
    else if (it.kind === "show") { const s = it.s, soon = s.inMin <= 60;
      ic = `<span class="mcm-ic show">${clock(s.t).replace(/ [AP]M/, "")}</span>`;
      tx = `${s.inMin <= 0 ? "starting now" : "starts in " + (s.inMin < 90 ? s.inMin + " min" : Math.floor(s.inMin / 60) + " h " + (s.inMin % 60) + " min")}`
        + (s.walk ? ` · ${s.walk.minutes} min walk` : s.located ? "" : " · location not mapped")
        + (s.leaveBy ? (s.late ? ` · <em>leave now</em>` : ` · leave by ${clock(s.leaveBy)}`) : "");
      right = soon ? `<span class="mcm-soon">soon</span>` : ""; }
    else if (it.kind === "food") { const av = it.d && it.d.avail ? it.d.avail[2] : undefined;
      ic = `<span class="mcm-ic food">${IC.fork}</span>`; tx = [it.d ? (it.d.status === "OPERATING" ? "Open" : "Closed") : "", typeof av === "number" ? `${av} min walk-up wait` : ""].filter(Boolean).join(" · "); }
    return `<button type="button" class="mcm-row-i" data-id="${esc(it.id)}">${ic}<span class="mcm-t"><b>${esc(it.name)}</b><span>${tx}</span></span><span class="mcm-r">${right}</span></button>`;
  }
  const TITLES = { rides: "Best next from here", short: "Short waits nearby", wc: "Nearest restrooms", water: "Water fountains", aid: "First aid & help", shows: "Coming up", food: "Food nearby" };
  function renderSheet() {
    if (S.detail) return renderDetail();
    const it = S.items, lens = S.lens, B = S.ui.body, from = S.Fmine ? "from you" : "from the entrance";
    let peek = "";
    const top = it[0];
    if (lens === "rides" || lens === "short") peek = top && top.r && typeof top.r.wait === "number" ? `${esc(C().shortName(top.name))} · ${top.r.wait} min wait · ${top.walk.minutes} min walk` : (liveOf().rides.length ? "No open rides with a posted wait" : "No live waits right now");
    else if (lens === "shows") peek = top ? `${esc(C().shortName(top.name))} · ${clock(top.s.t)}${top.s.leaveBy && !top.s.late ? " · leave by " + clock(top.s.leaveBy) : ""}` : "No more shows today";
    else peek = top ? `${esc(top.name)} · ${top.walk.minutes} min walk` : "None mapped here";
    const stamp = S.liveAt ? ` · ${clock(S.liveAt)}` : "";
    let html = `<div class="mcm-sh"><div class="mcm-sh-row"><h3>${TITLES[lens]}</h3><span class="mcm-shs">${from[0].toUpperCase() + from.slice(1)}${stamp}</span></div><p class="mcm-peek">${peek}</p></div>`;
    if (lens === "rides" || lens === "short" || lens === "food") {
      const cards = (lens === "food" ? it.filter(x => x.d ? x.d.status === "OPERATING" : true) : it.filter(x => x.r && x.r.status === "OPERATING" && typeof x.r.wait === "number")).slice(0, 10);
      html += cards.length ? `<div class="mcm-cards" role="list">${cards.map(cardHtml).join("")}</div>` : `<p class="mcm-empty">${lens === "short" ? "No open ride has a posted wait of 20 minutes or less right now." : "Nothing to show yet."}</p>`;
      html += `<div class="mcm-list">${lens === "rides" ? `<input class="mcm-search" type="search" placeholder="Search rides" aria-label="Search rides">` : ""}${it.map(rowHtml).join("")}</div>`;
      if (lens !== "food") html += `<p class="mcm-note mcm-list-note">Ranked by walking time ${from} plus the wait expected when you get there (the posted wait, nudged by today’s hourly prediction).</p>`;
    } else {
      html += it.length ? `<div class="mcm-list show">${it.slice(0, lens === "aid" ? 12 : 40).map(rowHtml).join("")}</div>` : `<p class="mcm-empty">${lens === "shows" ? "No more shows or parades listed for today." : S.park.straight ? "Restrooms, water and first aid need the park’s path map, which didn’t load. Check your connection and reopen the map." : "None mapped in OpenStreetMap for this park yet."}</p>`;
      if (lens === "water") html += `<p class="mcm-note">Free cups of ice water at any quick-service counter with a fountain drink dispenser.</p>`;
      if (lens === "wc" || lens === "water" || lens === "aid") html += `<p class="mcm-note">Locations © OpenStreetMap contributors. <a href="https://www.openstreetmap.org/note/new#map=19/${S.park.entry[0]}/${S.park.entry[1]}" target="_blank" rel="noopener">Report a wrong location</a></p>`;
      if (lens === "shows") html += `<p class="mcm-note">Leave-by = start − walk − ${"10 min (30 for fireworks and parades)"}. Show times from ThemeParks.wiki.</p>`;
    }
    B.innerHTML = html; B.scrollTop = 0;
    B.querySelectorAll("[data-id]").forEach(c => c.addEventListener("click", () => { S.lastInteract = Date.now(); if (S.sel === c.dataset.id) openDetail(c.dataset.id); else select(c.dataset.id, c.closest(".mcm-cards") ? "card" : "row"); }));
    B.querySelectorAll("[data-id]").forEach(c => c.classList.toggle("on", c.dataset.id === S.sel));
    const search = B.querySelector(".mcm-search");
    if (search) search.addEventListener("input", () => { const q = search.value.trim().toLowerCase(); B.querySelectorAll(".mcm-list .mcm-row-i").forEach(r => { r.hidden = q && !r.textContent.toLowerCase().includes(q); }); });
    const cards = B.querySelector(".mcm-cards");
    if (cards) {
      let t; cards.addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(() => {
        if (Date.now() - (S.progScroll || 0) < 700) return;
        const mid = cards.getBoundingClientRect().left + cards.clientWidth / 2; let best = null, bd = 1e9;
        cards.querySelectorAll(".mcm-card").forEach(c => { const r = c.getBoundingClientRect(), d = Math.abs(r.left + r.width / 2 - mid); if (d < bd) { bd = d; best = c; } });
        if (best && best.dataset.id !== S.sel) { S.lastInteract = Date.now(); select(best.dataset.id, "card"); }
      }, 140); }, { passive: true });
    }
    // async ride info (photos) when the host returns promises
    B.querySelectorAll(".mcm-card").forEach(c => {
      const id = c.dataset.id, it2 = S.items.find(x => x.id === id), fn = it2 && (it2.kind === "food" ? CFG.getRestaurantInfo : CFG.getRideInfo);
      if (!fn || c.querySelector("img")) return;
      try { const v = fn(id, it2.name); if (v && typeof v.then === "function") v.then(x => { if (x && x.img && c.isConnected) { const ph = c.querySelector(".mcm-noimg"); if (ph) ph.outerHTML = img(x.img); } }).catch(() => {}); } catch (e) { /* ignore */ }
    });
  }
  function openDetail(id) { S.detail = id; if (S.sel !== id) select(id, "silent"); renderDetail(); if (S.sheetH === "peek") setSheet("half"); }
  function closeDetail() { S.detail = null; renderSheet(); }
  function renderDetail() {
    const id = S.detail, B = S.ui.body, it = S.items.find(x => x.id === id) || itemFor(id); if (!it) { S.detail = null; return renderSheet(); }
    const inf = info(it) || {}, r = S.route && S.sel === id ? S.route : null, ent = S.park.ents[id];
    const land = ent ? ent.land : it.poi ? (C().landAt(S.park, it.poi.p) || {}).name : null;
    let big = "", tags = "", extra = "";
    if (it.kind === "ride") { const st = rideState(it.r);
      big = `<span class="${st.cls}">${st.cls === "down" ? "Down" : st.cls === "off" ? "Closed" : typeof it.r.wait === "number" ? it.r.wait + " min wait" : "Open"}</span>${r ? `<span>${IC.walk}${r.minutes} min walk</span>` : ""}${llTag(it.r).replace("mcm-tag ll", "ll")}`;
      if (it.r.single !== null && it.r.single !== undefined) tags += `<span class="mcm-tag">Single rider ${it.r.single} min</span>`;
      const fc = CFG.getForecast ? safe(() => CFG.getForecast(S.key, id)) : null;
      if (fc && fc.bars && fc.bars.length) { const mx = Math.max(30, ...fc.bars.map(b => b.wait || 0));
        extra = `<div class="mcm-spark" aria-label="Predicted waits by hour">${fc.bars.map(b => `<i class="${b.now ? "now" : b.best ? "best" : ""}" style="height:${Math.round((b.wait || 0) / mx * 100)}%" title="${esc(b.label)}: ${b.wait} min"></i>`).join("")}</div>`
          + `<div class="mcm-sparkx">${fc.bars.filter((_, i) => i % 3 === 0).map(b => `<span>${esc(b.label)}</span>`).join("")}</div>${fc.text ? `<p class="mcm-note">${esc(fc.text)}</p>` : ""}`; } }
    else if (it.kind === "show") { big = `<span class="show">${clock(it.s.t)}</span>${r ? `<span>${IC.walk}${r.minutes} min walk</span>` : ""}`;
      const times = (it.s.show.times || []).map(Date.parse).filter(t => t > now() - 5 * 60e3).slice(0, 6).map(clock).join(" · ");
      extra = `<p class="mcm-note">${it.s.leaveBy ? (it.s.late ? "Leave now to arrive about " + it.s.buffer + " min early." : `Leave by <b>${clock(it.s.leaveBy)}</b> (walk ${it.s.walk.minutes} min + ${it.s.buffer} min to find a spot).`) : ""}${times ? `<br>Today: ${esc(times)}` : ""}</p>`; }
    else if (it.kind === "poi") { big = `<span class="${it.poiKind}">${esc(C().POI_KINDS[it.poiKind] || "")}</span>${r ? `<span>${IC.walk}${r.minutes} min walk</span>` : ""}`;
      const f = it.poiKind === "wc" ? C().wcFlags(it.poi) : {};
      tags = [f.companion ? "Companion / unisex" : "", f.changing ? "Changing table" : "", f.wheelchair ? "Wheelchair accessible" : ""].filter(Boolean).map(x => `<span class="mcm-tag">${x}</span>`).join(""); }
    else if (it.kind === "food") { big = `${it.d ? `<span class="${it.d.status === "OPERATING" ? "open" : "off"}">${it.d.status === "OPERATING" ? "Open" : "Closed"}</span>` : ""}${r ? `<span>${IC.walk}${r.minutes} min walk</span>` : ""}`; }
    if (land && land !== S.park.name) tags = `<span class="mcm-tag">${esc(land)}</span>` + tags;
    if (inf.height) tags += `<span class="mcm-tag">${esc(inf.height)}</span>`;
    const canOpen = it.kind === "ride" ? CFG.onOpenRide : it.kind === "food" ? CFG.onOpenRestaurant : null;
    if (it.kind === "ride") extra = rideMetaHtml(it).replace("mcm-meta", "mcm-meta big") + extra;
    const acts = `<div class="mcm-acts"><button type="button" class="pri" data-a="walk">${IC.walk} Walk there${r ? " · " + r.minutes + " min" : ""}</button>${canOpen ? `<button type="button" data-a="open">${it.kind === "ride" ? "Waits & details" : "Menu & details"}</button>` : ""}</div>`;
    B.innerHTML = `<div class="mcm-dhead"><button type="button" class="mcm-back" aria-label="Back to list">${IC.back}</button><h2>${esc(it.name)}</h2></div>
      ${acts}
      <div class="mcm-hero${inf.img ? "" : " noimg"}">${img(inf.hero || inf.img)}<div class="mcm-big">${big}</div></div>
      <div class="mcm-dt"><div class="mcm-tags">${tags}</div>${inf.desc ? `<p class="mcm-desc">${esc(inf.desc)}</p>` : ""}${extra}
      ${r && r.train.length ? `<p class="mcm-note">${IC.train} Includes the ${esc(r.train[0].label)} (about ${r.train[0].minutes} min, estimate).</p>` : ""}
      ${r ? `<p class="mcm-note">${S.Fmine ? "From your location" : "From the park entrance"}${S.prefs.stepFree ? " · step-free" : ""}${S.prefs.shade ? " · prefers covered paths" : ""}. ${r.straight ? "Straight-line estimate (the park’s path map didn’t load)." : "Walking times assume an easy 75 m a minute."}</p>` : ""}</div>`;
    B.scrollTop = 0;
    B.querySelector(".mcm-back").onclick = closeDetail;
    B.querySelector('[data-a="walk"]').onclick = () => { setSheet("peek"); if (S.me && S.Fmine) { S.follow = 1; syncFollow(); S.engine && S.engine.center([S.me.lat, S.me.lon], pad(), 17.6); } else select(id, "pin"); };
    const o = B.querySelector('[data-a="open"]'); if (o) o.onclick = () => canOpen(id, o);
    if (CFG.decorateDetail) safe(() => CFG.decorateDetail(B.querySelector(".mcm-acts"), it, S.key));
    if (!inf.img) { const fn = it.kind === "food" ? CFG.getRestaurantInfo : CFG.getRideInfo; const v = fn ? safe(() => fn(id, it.name)) : null;
      if (v && typeof v.then === "function") v.then(x => { if (x && S.detail === id) { inf.img = x.img; renderDetailInfo(x); } }).catch(() => {}); }
  }
  function renderDetailInfo(x) { const hero = S.ui.body.querySelector(".mcm-hero"); if (hero && x.img && !hero.querySelector("img")) { hero.insertAdjacentHTML("afterbegin", img(x.img)); hero.classList.remove("noimg"); } }
  const safe = fn => { try { return fn(); } catch (e) { return null; } };
  function itemFor(id) {   // a ride/show selected from another lens
    const e = S.park.ents[id]; if (!e) return null;
    const live = liveOf(), r = (live.rides || []).find(x => x.id === id), F = ensureField();
    if (e.type === "A") return { kind: "ride", id, name: e.name, r: r || { status: "UNKNOWN" }, walk: C().distTo(F, id) };
    if (e.type === "R") return { kind: "food", id, name: e.name, d: (live.dining || []).find(x => x.id === id) || null, walk: C().distTo(F, id) };
    const s = C().upcomingShows(S.park, (live.shows || []).filter(x => x.id === id), F, now(), 24)[0];
    return s ? { kind: "show", id, name: e.name, s, walk: s.walk } : null;
  }

  // ------------------------------------------------------------------ lens + recompute
  function setLens(lens, keepSel) {
    if (!LENSES.some(l => l[0] === lens)) return;
    S.lens = lens; S.el.dataset.lens = lens;
    S.ui.chips.querySelectorAll(".mcm-chip").forEach(b => { const on = b.dataset.lens === lens; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
    if (!keepSel) { S.sel = null; S.detail = null; }
    recompute(true, !keepSel);
  }
  function recompute(rerank, autoSelect) {
    if (!S.park || !S.open) return;
    const browsing = Date.now() - S.lastInteract < 4000 && !autoSelect;
    if (rerank && !browsing) buildItems();
    else ensureField();
    if (S.engine) drawLensPins();
    if (!S.detail) renderSheet(); else renderDetail();
    // default selection: best item, so a route is always drawn for the lens
    const first = S.items.find(x => x.walk && (x.kind !== "ride" || (x.r.status === "OPERATING" && typeof x.r.wait === "number")));
    if (autoSelect && first && !S.focus && S.Fmine) select(first.id, "pin");
    else if (S.sel) { drawRoute(S.sel); markSelected(); }
    else if (S.engine) S.engine.geo("route", FC([]));
    updateSummary(); setTimeout(declutter, 60);
  }
  function updateSummary() {
    const live = liveOf(), open = (live.rides || []).filter(r => r.status === "OPERATING" && S.park.ents[r.id] && S.park.ents[r.id].type === "A").length;
    S.ui.parkName.textContent = S.park.name;
    S.ui.sum.textContent = `· ${clock(now())}${live.rides && live.rides.length ? ` · ${open} open` : ""}`;
  }

  // ------------------------------------------------------------------ park loading
  const parkWait = {};
  function fetchPark(key) {
    if (S.parks[key]) return Promise.resolve(S.parks[key]);
    if (parkWait[key]) return parkWait[key];
    const get = CFG.loadPark ? Promise.resolve().then(() => CFG.loadPark(key)) : fetch(CFG.dataBase + `park_${key}.json`).then(r => { if (!r.ok) throw new Error("Map data HTTP " + r.status); return r.json(); });
    return parkWait[key] = get.then(doc => { const t = performance.now(); const p = C().decode(doc, key); S.metrics.decodeMs = +(performance.now() - t).toFixed(1); S.parks[key] = p; return p; })
      .finally(() => { delete parkWait[key]; });
  }
  // the park file, or (when it can't load) the host's stand-in: pins from live positions, straight-line walking times
  function parkOrFallback(key) {
    return fetchPark(key).catch(err => {
      if (!CFG.parkFallback) throw err;
      return Promise.resolve(CFG.parkFallback(key)).then(p => { if (!p) throw err; S.metrics.fallback = String(err && err.message || err); return p; });
    });
  }
  function pickEngine() {
    if (CFG.engine === "leaflet") return "leaflet";
    if (CFG.engine === "maplibre") return "maplibre";
    return hasWebGL() ? "maplibre" : "leaflet";
  }
  async function mountEngine() {
    const want = pickEngine(); let kind = want;
    S.ui.loading.hidden = false; S.ui.loading.firstElementChild.textContent = "Loading map…";
    const t0 = performance.now();
    try { await loadLib(kind); }
    catch (e) { if (kind === "maplibre") { kind = "leaflet"; await loadLib(kind); } else throw e; }
    S.metrics.libMs = Math.round(performance.now() - t0);
    if (S.engine && S.engineKind === kind && S.engineKey === S.key && S.enginePark === S.park) return;
    if (S.engine) { S.engine.destroy(); S.engine = null; S.markers = { ride: {}, lens: [], land: [], me: null, eta: null }; S.ui.map.innerHTML = ""; }
    const t1 = performance.now();
    S.engine = await (kind === "maplibre" ? mlEngine : lfEngine)(S.ui.map, S.park, palette());
    S.metrics.engineMs = Math.round(performance.now() - t1); S.engineKind = kind; S.engineKey = S.key; S.enginePark = S.park;
    S.el.dataset.engine = kind;
    S.ui.attr.querySelector(".mcm-attr-tiles").hidden = kind !== "maplibre" || !CFG.tiles;
    S.engine.on("moveend", () => setTimeout(declutter, 0));
    S.engine.on("dragstart", () => { S.lastInteract = Date.now(); if (S.follow) { S.follow = 0; syncFollow(); } });
    if (kind === "maplibre") S.engine.map.on("rotate", () => { if (S.markers.me) drawMe(); });
  }

  // ------------------------------------------------------------------ public API
  const api = {
    /** configure once: see CFG keys at the top of this file */
    init(opts) { Object.assign(CFG, opts || {}); if (!S.inited) { buildShell(); S.inited = true; } return api; },
    /** open the map for a park ("mk" | park id | park object | name), optionally focusing an entity id */
    async open(park, focusId) {
      if (!S.inited) api.init();
      const key = C().parkKey(park) || S.key || "mk";
      S.metrics = { t0: performance.now() };
      S.open = true; S.el.hidden = false; S.focus = focusId || null; D.documentElement.classList.add("mcm-open");
      setSheet(S.sheetH || "half", true); syncOpts(); syncFollow();
      const changed = key !== S.key; S.key = key;
      try {
        S.ui.loading.hidden = false; S.ui.loading.firstElementChild.textContent = "Loading map…";
        S.park = await parkOrFallback(key); S.metrics.dataMs = Math.round(performance.now() - S.metrics.t0);
        if (!S.open || S.key !== key) return;
        S.el.classList.toggle("mcm-straight", !!S.park.straight);
        if (S.park.straight) setTimeout(() => toast("Walking times are straight-line estimates: the park’s path map didn’t load.", 4200), 400);
        if (changed) { S.F = null; S.Fpos = null; S.sel = null; S.detail = null; }
        updateSummary(); updateWhere();
        buildItems(); renderSheet();            // the list works even before (or without) the map engine
        await mountEngine();
        if (!S.open) return;
        drawLandLabels(); drawRidePins(); drawMe();
        S.ui.loading.hidden = true;
        if (CFG.autoLocate) startLocate();
        setLens(S.lens, !!focusId);
        if (focusId && (S.park.ents[focusId])) { if (S.park.ents[focusId].type === "R") setLens("food", true); else if (S.park.ents[focusId].type === "S") setLens("shows", true); select(focusId, "pin"); openDetail(focusId); }
        else if (!S.sel) { const o = origin(); if (o.mine) S.engine.center(o.p, pad(), 17, 0); else S.engine.fit(S.park.outline, Object.assign(pad(), { left: 12, right: 12, top: (S.ui.top.offsetHeight || 100) + 4, bottom: sheetPx() + 40 }), 17, 0); }
        S.metrics.readyMs = Math.round(performance.now() - S.metrics.t0);
        S.ready = true; S.focus = null; setTimeout(declutter, 600);
      } catch (e) {
        S.ui.loading.hidden = false; S.ui.loading.firstElementChild.innerHTML = `${esc(e.message || "The map couldn’t load.")} <button type="button" class="mcm-retry">Try again</button>`;
        const b = S.ui.loading.querySelector(".mcm-retry"); if (b) b.onclick = () => api.open(key, focusId);
        S.metrics.error = String(e && e.message || e);
      }
    },
    /** hide the map; keeps the engine for an instant reopen (call destroy() to free it) */
    close() {
      if (!S.open) return; S.open = false; S.el.hidden = true; D.documentElement.classList.remove("mcm-open");
      stopLocate(); if (S.compassOff) S.compassOff(); S.follow = 0;
      if (CFG.onClose) try { CFG.onClose(); } catch (e) { /* host */ }
    },
    destroy() { api.close(); if (S.engine) S.engine.destroy(); S.engine = null; if (S.el) S.el.remove(); S.inited = false; S.markers = { ride: {}, lens: [], land: [], me: null, eta: null }; },
    /** live data: the v1 `data` object (data[parkId] = {rides, dining, shows}) or one park's {rides, dining, shows} plus parkKey */
    refresh(data, parkKeyOrId, at) {
      if (!data) return;
      const M = C(), put = (k, d) => { if (!k || !d) return; const prev = S.live[k];
        (d.rides || []).forEach(r => { if (r.status === "DOWN" && !(prev && (prev.rides || []).some(x => x.id === r.id && x.status === "DOWN"))) S.downSeen[r.id] = S.downSeen[r.id] || now();
          if (r.status !== "DOWN") delete S.downSeen[r.id]; });
        S.live[k] = { rides: d.rides || [], dining: d.dining || [], shows: d.shows || [] }; };
      if (Array.isArray(data.rides) || Array.isArray(data.shows)) put(M.parkKey(parkKeyOrId) || S.key, data);
      else Object.keys(data).forEach(id => put(M.parkKey(id), data[id]));
      S.liveAt = at || now();
      if (S.open && S.park && S.engine) { drawRidePins(); recompute(true); }
      else if (S.open && S.park) { buildItems(); renderSheet(); }
    },
    setLens, select: id => select(id, "pin"), openDetail, closeDetail,
    /** Escape / Back inside the map: closes the top-most layer (park menu, options, detail). True when something closed. */
    escape() {
      if (!S.open) return false;
      if (S.ui.menu && !S.ui.menu.hidden) { S.ui.menu.hidden = true; S.ui.park.setAttribute("aria-expanded", "false"); return true; }
      if (S.ui.opts && !S.ui.opts.hidden) { S.ui.opts.hidden = true; S.ui.optsBtn.setAttribute("aria-expanded", "false"); return true; }
      if (S.detail) { closeDetail(); return true; }
      return false;
    },
    /** the decoded park file (loads it if needed); rejects when it can't load */
    loadPark: key => fetchPark(C().parkKey(key)),
    parkData: key => S.parks[C().parkKey(key)] || null,
    /** host-provided location (e.g. v1's `here`), or for tests: {lat, lon, acc, heading} */
    setPosition(p) { if (!p) return; if (typeof p.heading === "number") S.heading = p.heading; setPos({ lat: p.lat, lon: p.lon, acc: p.acc || 10, at: p.at || Date.now() }); },
    setSheet, setPrefs(p) { Object.assign(S.prefs, p || {}); savePrefs(); syncOpts(); S.F = null; if (S.open) recompute(true); },
    isOpen: () => S.open,
    route(to, opts) { return S.park ? C().route(S.park, origin().p, to, Object.assign({}, S.prefs, opts || {})) : null; },
    metrics: () => Object.assign({ engine: S.engineKind, fallbackLayers: S.engine ? S.engine.usingFallback() : null }, S.metrics),
    state: () => ({ open: S.open, park: S.key, lens: S.lens, sel: S.sel, detail: S.detail, sheet: S.sheetH, engine: S.engineKind, ready: !!S.ready, me: S.me, follow: S.follow,
      items: S.items.length, pins: Object.keys(S.markers.ride).length + S.markers.lens.length, miniPins: S.el ? S.el.querySelectorAll(".mcm-pin.mini,.mcm-poi.mini").length : 0,
      route: S.route ? { metres: S.route.metres, minutes: S.route.minutes } : null, where: S.ui.where && S.ui.where.textContent }),
    LIBS,
  };
  root.MC = root.MC || {}; root.MC.map = api;
})(typeof window !== "undefined" ? window : globalThis);

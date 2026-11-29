/* ---------- in-park map: app glue ----------
   The Map tab opens MC.map (83-map-ui.js) full screen in #mapSheet: a themed vector map of the park, live wait pins,
   walking routes computed on the phone over the park's footpaths (data/maps/park_<k>.json, © OpenStreetMap contributors,
   ODbL), lenses for restrooms, water, first aid, food and shows, and "best next rides from here".
   Location stays on the phone: it is never sent anywhere. The app reads it only after you open the map or tap the locate
   button, or on start-up if you already allowed it before (then the Map tab and a banner say which park you're in).
   This file keeps the functions the rest of the app calls: openMap, closeMap, refreshMapPins, updateFab, herePark,
   hereBanner, bestFromHere, ensureGeo/storeGeo (ride positions from ThemeParks.wiki, the fallback when a park file fails). */
// south, west, north, east: each park's attractions, shows and restaurants plus about 130 m (ThemeParks.wiki locations, Nov 2026)
const PARK_BOX = {
  [PARKS[0].id]: [28.4153, -81.5864, 28.4226, -81.5767],
  [PARKS[1].id]: [28.3661, -81.5549, 28.3768, -81.5449],
  [PARKS[2].id]: [28.3527, -81.5641, 28.3624, -81.5569],
  [PARKS[3].id]: [28.3536, -81.5939, 28.3665, -81.5861],
};
const GEO_KEY = "mc-geo-v1", GEO_TTL = 7 * 864e5;
let geo = {};
try { geo = JSON.parse(localStorage.getItem(GEO_KEY) || "{}") || {}; } catch (e) { geo = {}; }
let here = null;   // { lat, lon, acc, at } — the last position the phone gave us
const parkAt = (lat, lon) => PARKS.find(p => { const b = PARK_BOX[p.id]; return lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3]; }) || null;
const herePark = () => (here && Date.now() - here.at < 20 * 60e3 ? parkAt(here.lat, here.lon) : null);
function distM(a, b) {   // metres between two [lat, lon] points
  const R = 6371000, r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const walkMin = m => Math.max(1, Math.round(m * 1.35 / 75));   // fallback only: paths wind (~1.35× a straight line) at 75 m a minute
function storeGeo(park, json) {
  const pts = {};
  ((json && json.children) || []).forEach(e => {
    const l = e && e.location;
    if (!l || typeof l.latitude !== "number" || typeof l.longitude !== "number" || !["ATTRACTION", "RESTAURANT", "SHOW"].includes(e.entityType)) return;
    pts[e.id] = [+l.latitude.toFixed(6), +l.longitude.toFixed(6), e.entityType[0], e.name];
  });
  if (!Object.keys(pts).length) return null;
  geo[park.id] = { at: Date.now(), pts };
  try { localStorage.setItem(GEO_KEY, JSON.stringify(geo)); } catch (e) { /* storage full or blocked: keep it for this visit */ }
  return pts;
}
const geoWait = {};
function ensureGeo(park) {
  const g = geo[park.id];
  if (g && Date.now() - g.at < GEO_TTL) return Promise.resolve(g.pts);
  if (dirBusy[park.id]) return dirBusy[park.id].then(() => (geo[park.id] ? geo[park.id].pts : ensureGeo(park)));
  if (!geoWait[park.id]) geoWait[park.id] = request(`${BASE}/entity/${park.id}/children`, false)
    .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then(j => storeGeo(park, j) || (g ? g.pts : {}))
    .catch(err => { if (g) return g.pts; throw err; })      // an old copy beats no pins
    .finally(() => { delete geoWait[park.id]; });
  return geoWait[park.id];
}

// ----- park map files (data/maps/park_<k>.json)
// tools/build.py fills this in: the site build lists hashed file names ("data/maps/park_mk.<hash>.json", fetched when the
// map opens and kept in the Cache Storage for offline use); the single-file build embeds each file gzipped as base64.
const MAP_FILES = /*MAP-FILES-START*/null/*MAP-FILES-END*/;
const MAP_CACHE = "mc-park-maps-v1";
async function gunzipB64(b64) {
  if (typeof DecompressionStream !== "function") throw new Error("This browser can’t unpack the park map.");
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}
async function fetchMapFile(url, key) {
  let cache = null;
  try { if (window.caches && location.protocol !== "file:") cache = await caches.open(MAP_CACHE); } catch (e) { cache = null; }
  if (cache) { try { const hit = await cache.match(url); if (hit) return await hit.json(); } catch (e) { /* fall through to the network */ } }
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (cache) {   // keep only this version of the park's file
      try { await cache.put(url, r.clone()); (await cache.keys()).forEach(q => { if (q.url.includes(`park_${key}.`) && !q.url.endsWith(url)) cache.delete(q); }); } catch (e) { /* storage full */ }
    }
    return await r.json();
  } catch (err) {
    if (cache) {   // offline after a new version shipped: an older copy of the same park still beats none
      try { const old = (await cache.keys()).find(q => q.url.includes(`park_${key}.`)); if (old) return await (await cache.match(old)).json(); } catch (e) { /* none */ }
    }
    throw err;
  }
}
async function loadParkDoc(key) {
  const f = MAP_FILES && MAP_FILES[key];
  if (f && f.gz) return JSON.parse(await gunzipB64(f.gz));
  return fetchMapFile(typeof f === "string" ? f : `data/maps/park_${key}.json`, key);
}
// No park file: pins at ThemeParks.wiki's positions and straight-line walking times, as before.
function fallbackPark(key) {
  const park = PARKS.find(p => p.key === key);
  return ensureGeo(park).then(pts => (pts && Object.keys(pts).length ? MC.mapcore.synth(key, pts, PARK_BOX[park.id]) : null));
}

// ----- predictions for the map (52-predictions.js), memoised for a minute: cards, ranking and the detail chart share them
const parkOfKey = key => PARKS.find(p => p.key === key);
const liveRide = (park, id) => park && data[park.id] ? data[park.id].rides.find(r => r.id === id) || null : null;
const mapPredMemo = new Map();
function mapPrediction(park, ride) {
  const k = `${ride.id}|${ride.status}|${ride.wait}|${Math.floor(Date.now() / 60e3)}`;
  if (mapPredMemo.has(k)) return mapPredMemo.get(k);
  if (mapPredMemo.size > 400) mapPredMemo.clear();
  let pr = null;
  try { pr = ridePrediction(park, ride); } catch (e) { pr = null; }
  mapPredMemo.set(k, pr);
  return pr;
}
// predicted wait at a (fractional) park hour, reading each hourly value at the middle of its hour
function predAt(pred, h) {
  const pts = pred.filter(p => p.wait != null).map(p => [p.hour + 0.5, p.raw != null ? p.raw : p.wait]);
  if (!pts.length) return null;
  if (h <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (h <= pts[i][0]) { const [a, va] = pts[i - 1], [b, vb] = pts[i]; return va + (vb - va) * (h - a) / (b - a); }
  return pts[pts.length - 1][1];
}
// The wait you'd expect on arrival: the posted wait moved by the prediction's trend over the walk (at most ±50%).
function arrivalWait(park, ride, walk) {
  if (ride.status !== "OPERATING" || typeof ride.wait !== "number") return null;
  const pr = mapPrediction(park, ride);
  if (!pr || !pr.openNow || pr.now == null) return null;
  const a = predAt(pr.pred, pr.now), b = predAt(pr.pred, pr.now + walk / 60);
  if (a == null || b == null) return null;
  const lim = ride.wait * 0.5;
  return ride.wait + Math.max(-lim, Math.min(lim, b - a));
}
function rideMapMeta(park, ride) {
  const out = {};
  try { out.vs = rideVsUsual(park, ride); } catch (e) { /* no curve */ }
  try { const t = rideTrend(park, ride); if (t && t.dir !== "flat") out.trend = t.dir; } catch (e) { /* no samples */ }
  const pr = ride.status === "OPERATING" ? mapPrediction(park, ride) : null, b = pr && pr.best;
  if (b && b.best && b.best.length) {
    const fh = MC.crowd.util.fmtHour;
    out.best = b.code === "now" ? "Today’s low: now" : b.code === "wait" ? `Shorter ~${fh(b.until)} (${b.bestWait} min)` : `Best ${b.span} (~${b.bestWait} min)`;
  }
  return out;
}
function rideMapForecast(park, ride) {
  const pr = mapPrediction(park, ride);
  if (!pr || !pr.pred.length) return null;
  const best = new Set((pr.best && pr.best.best || []).map(x => x.hour)), nowH = pr.openNow && pr.now != null ? Math.floor(pr.now) : null;
  const bars = pr.pred.filter(p => p.wait != null).map(p => ({ label: hourShort(p.hour), wait: p.wait, now: nowH !== null && p.hour === nowH, best: best.has(p.hour) }));
  if (bars.length < 3) return null;
  const b = pr.best;
  return { bars, text: `${PHASE_LABEL[pr.phase]} by the hour${b && b.call ? `. ${b.call}${b.why ? ": " + b.why : ""}` : ""}.` };
}

// ----- the map view
let mapViewReady = false;
function initMapView() {
  if (mapViewReady) return;
  mapViewReady = true;
  MC.map.init({
    container: $("mapSheet"), autoLocate: false, loadPark: loadParkDoc, parkFallback: fallbackPark,
    onLocate: () => { startWatch(); locateOnce().catch(e => { if (mapOpen) toast(locErr(e)); }); },
    getRideInfo: id => {
      const ri = RIDES.byId[id]; if (!ri) return null;
      return { img: ri.i && ri.i.length ? disneyImg(ri.i[0], 240, 260) : null, hero: ri.i && ri.i.length ? disneyImg(ri.i[0], 800, 340) : null,
        desc: ri.d || null, height: ri.h ? "Height " + ri.h.replace(/(\d)in/, "$1 in").replace(/(\d)cm/, "$1 cm") : null };
    },
    getForecast: (key, id) => { const p = parkOfKey(key), r = liveRide(p, id); return r ? rideMapForecast(p, r) : null; },
    rideMeta: (key, ride) => rideMapMeta(parkOfKey(key), ride),
    rideAdjust: (key, ride, walk) => arrivalWait(parkOfKey(key), ride, walk),
    decorateDetail: (acts, it, key) => {
      const p = parkOfKey(key), r = it.kind === "ride" ? liveRide(p, it.id) : null;
      if (r && r.status === "DOWN") acts.appendChild(watchBtn(p, r, "watch-btn"));
    },
    onOpenRide: (id, btn) => { const p = parkOfKey(MC.map.state().park), r = liveRide(p, id); if (r) openRide(p, r, btn); },
    onOpenRestaurant: id => { location.hash = restHref({ id }).slice(1); },
    onClose: () => { if (mapOpen) closeMap(); },
  });
}

// ----- where am I
let lastHerePark = null;
function setHere(pos) {
  here = { lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy, at: Date.now() };
  const hp = herePark(), changed = (hp && hp.id) !== (lastHerePark && lastHerePark.id);
  lastHerePark = hp;
  updateFab();
  if (changed && !mapOpen && (isGlance() || currentPark())) render();   // show or remove the "You're in …" banner
  if (mapOpen) MC.map.setPosition({ lat: here.lat, lon: here.lon, acc: here.acc, at: here.at });
  return here;
}
function locateOnce() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) { rej(new Error("This browser can’t share your location.")); return; }
    navigator.geolocation.getCurrentPosition(p => res(setHere(p)), rej, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
}
// Ask nothing on start-up: only use location automatically when the person already allowed it.
async function autoLocate() {
  try {
    if (!navigator.geolocation || !navigator.permissions) return;
    const st = await navigator.permissions.query({ name: "geolocation" });
    if (st.state === "granted") await locateOnce();
  } catch (e) { /* no permission API or no fix: stay quiet */ }
}
const locErr = e => e && e.code === 1 ? "Location is off for this site. Allow it in your browser settings to see where you are."
  : e && e.code === 3 ? "Your phone didn’t find your location in time. Tap the locate button to try again."
  : (e && e.message) || "Your location isn’t available right now.";
// The Map tab shows a green dot while you're inside a park (location already allowed), and is the current tab while the map is open.
function updateFab() {
  const t = $("tabMap"), hp = herePark();
  t.classList.toggle("here", !!hp);
  t.setAttribute("aria-label", hp ? `Park map. You’re in ${hp.name}` : "Park map");
  syncTabs();
}
// The "You're in …" banner on the main page and that park's page.
function hereBanner(park) {
  const hp = herePark();
  if (!hp || (park && park.id !== hp.id)) return null;
  const box = el("section", "here-banner"), t = el("div");
  const tb = el("b"); tb.appendChild(icon("pin")); tb.appendChild(document.createTextNode(` You’re in ${hp.name}`)); t.appendChild(tb);
  const best = bestFromHere(hp, 1)[0];
  if (!geo[hp.id]) ensureGeo(hp).then(() => { if (!mapOpen && herePark() === hp && (isGlance() || currentPark() === hp)) render(); }).catch(() => {});
  t.appendChild(el("small", "", best ? `Best next ride from here: ${best.r.name} · ${best.walk} min walk + ${best.r.wait} min wait` : "Open the map to see what’s around you."));
  const b = el("button", "btn", "Open map"); b.type = "button"; b.onclick = () => openMap(hp, null, b);
  box.append(t, b);
  return box;
}
// Open rides ranked by real walking time from here (the park's footpaths) plus the wait expected on arrival.
// Until the park file is in (it loads in the background), straight-line × 1.35 from ThemeParks.wiki positions.
function bestFromHere(park, n) {
  const d = data[park.id];
  if (!here || !d) return [];
  const me = [here.lat, here.lon];
  initMapView();
  const dp = MC.map.parkData(park.key);
  if (dp) {
    const F = MC.mapcore.field(dp, me);
    if (F) return MC.mapcore.rankRides(dp, d.rides, F, { limit: n, adjust: (r, w) => arrivalWait(park, r, w) })
      .map(x => ({ r: x.ride, m: x.walk.metres, walk: x.walk.minutes, score: x.score }));
  }
  MC.map.loadPark(park.key).then(() => { if (!mapOpen && herePark() === park && (isGlance() || currentPark() === park)) render(); }).catch(() => {});
  const g = geo[park.id];
  if (!g) return [];
  return d.rides.filter(r => r.status === "OPERATING" && typeof r.wait === "number" && g.pts[r.id])
    .map(r => { const m = distM(me, g.pts[r.id]); return { r, m, walk: walkMin(m), score: walkMin(m) + r.wait }; })
    .sort((a, z) => a.score - z.score || a.m - z.m).slice(0, n);
}

// ----- open / close
let mapOpen = false, watchId = null, mapOpener = null;
const liveAt = () => (fetchedAt ? fetchedAt.getTime() : Date.now());
async function openMap(park, focusId, opener) {
  park = park || herePark() || currentPark() || (isRest() && findRest(safeDecode(location.hash.slice(3))) || {}).park || PARKS[0];
  mapOpener = opener || document.activeElement;
  if (!mapOpen) { try { if (history.state && history.state.sheet && !sheetOpen) history.replaceState({ map: 1 }, ""); else history.pushState({ map: 1 }, ""); } catch (e) { /* not available */ } }
  mapOpen = true;
  $("mapSheet").hidden = false;
  document.body.style.overflow = "hidden";
  updateFab();
  initMapView();
  MC.map.refresh(data, null, liveAt());
  if (here) MC.map.setPosition({ lat: here.lat, lon: here.lon, acc: here.acc, at: here.at });
  startWatch();
  const done = MC.map.open(park.key, focusId || null);
  const x = $("mapSheet").querySelector(".mcm-close"); if (x) x.focus({ preventScroll: true });
  await done;
}
function startWatch() {
  if (watchId !== null || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition(p => setHere(p), e => { if (mapOpen && e && e.code === 1) { stopWatch(); toast(locErr(e)); } },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
}
function stopWatch() { if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; } }
function closeMap(fromNav) {
  if (!mapOpen) return;
  mapOpen = false;
  stopWatch();
  if (mapViewReady) MC.map.close();
  $("mapSheet").hidden = true;
  if (!sheetOpen) document.body.style.overflow = "";
  updateFab();
  if (!fromNav && history.state && history.state.map) { try { history.back(); } catch (e) { /* ignore */ } }
  if (!fromNav && mapOpener && document.contains(mapOpener)) mapOpener.focus();
}
// Back button: a ride sheet opened from the map closes first, then the map.
window.addEventListener("popstate", () => { if (mapOpen && !sheetOpen && !(history.state && history.state.map)) closeMap(true); });
// capture phase: runs before the ride sheet's own Escape handler, so Escape closes only the top layer
// (inside the map: the park menu, walking options or a detail card first, then the map)
window.addEventListener("keydown", e => { if (e.key === "Escape" && mapOpen && !sheetOpen && !MC.map.escape()) closeMap(); }, true);
// Live waits refreshed while the map is open: recolour the pins and re-rank.
function refreshMapPins() { if (mapViewReady) MC.map.refresh(data, null, liveAt()); }
updateFab();
autoLocate();

// Phones put the page to sleep. Refresh when it comes back after a couple of minutes.
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 120000) loadAll();
});

// Keep live pages current while the app stays open: refresh every 5 minutes when the page is visible and showing live data.
const AUTO_REFRESH = 5 * 60e3;
setInterval(() => {
  const watching = watchingDown(), every = watching ? 2 * 60e3 : AUTO_REFRESH;   // every 2 minutes while you wait on a down ride
  if ((document.hidden && !watching) || loading || !fetchedAt || Date.now() - fetchedAt.getTime() < every - 5000) return;
  if (!watching && isPlanner()) return;
  loadAll();
}, 30e3);
$("refresh").onclick = loadAll;
// A page change never leaves a ride or restaurant sheet floating over the new page.
const scrollAt = {};   // last scroll position of each page, so Back from a restaurant page returns to your place
window.addEventListener("hashchange", e => {
  const from = new URL(e.oldURL).hash, to = location.hash;
  scrollAt[from] = window.scrollY;
  prevRoute = routeKeyOf(from);
  acClose(); if (sheetOpen) closeSheet(true); closeMap(true);
  render();
  window.scrollTo(0, from.startsWith("#r/") && scrollAt[to] ? scrollAt[to] : 0);
  const m = $("main"); m.classList.remove("page-in"); void m.offsetWidth; m.classList.add("page-in");
});
$("main").addEventListener("animationend", e => { if (e.target === $("main")) $("main").classList.remove("page-in"); });

// Text boxes redraw on "input" (after a short pause while typing); menus and checkboxes redraw on "change".
// Listening to both for everything meant each change drew the page twice, and each keystroke redrew it immediately.
const debounce = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
const onRideFilter = () => { const p = currentPark(); if (p) filterRides(p); };
$("q").addEventListener("input", debounce(onRideFilter, 120));
["sort", "hideClosed"].forEach(id => $(id).addEventListener("change", onRideFilter));
const onDiningFilter = () => { if (isDining()) renderDining(); };
$("dq").addEventListener("input", debounce(onDiningFilter, 120));
["party", "walkOnly", "dsort"].forEach(id => $(id).addEventListener("change", onDiningFilter));
const onShowFilter = () => { if (isShows()) renderDay(); };
$("sq").addEventListener("input", debounce(onShowFilter, 120));
["spark", "stype", "ssort", "shideDone"].forEach(id => $(id).addEventListener("change", onShowFilter));


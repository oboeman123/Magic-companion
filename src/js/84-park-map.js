/* ---------- in-park map ----------
   A full-screen map (Leaflet + OpenStreetMap, loaded only when the map opens) with live wait pins for rides, restaurants
   and shows, your position, and a "from here" list ranked by walking time plus wait.
   Location stays on the phone: it is never sent anywhere. The app reads it only after you open the map or tap Find me,
   or on start-up if you already allowed it before (then the button and a banner say which park you're in). */
const LEAFLET = { css: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", js: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  cssSri: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=", jsSri: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" };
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
const walkMin = m => Math.max(1, Math.round(m * 1.35 / 75));   // park paths wind (~1.35× a straight line) at an easy 75 m a minute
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
let leafletWait = null;
function loadLeaflet() {
  if (window.L && window.L.map) return Promise.resolve(window.L);
  if (!leafletWait) leafletWait = new Promise((res, rej) => {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = LEAFLET.css; css.integrity = LEAFLET.cssSri; css.crossOrigin = "";
    document.head.appendChild(css);
    const js = document.createElement("script");
    js.src = LEAFLET.js; js.integrity = LEAFLET.jsSri; js.crossOrigin = "";
    js.onload = () => res(window.L);
    js.onerror = () => { js.remove(); leafletWait = null; rej(new Error("The map couldn’t load. Check your connection and try again.")); };
    document.head.appendChild(js);
  });
  return leafletWait;
}

// ----- where am I
let lastHerePark = null;
function setHere(pos) {
  here = { lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy, at: Date.now() };
  const hp = herePark(), changed = (hp && hp.id) !== (lastHerePark && lastHerePark.id);
  lastHerePark = hp;
  updateFab();
  if (changed && !mapOpen && (isGlance() || currentPark())) render();   // show or remove the "You're in …" banner
  if (mapOpen) onMapMove();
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
  : e && e.code === 3 ? "Your phone didn’t find your location in time. Tap Find me to try again."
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
// Open rides ranked by walking time from here plus the posted wait.
function bestFromHere(park, n) {
  const g = geo[park.id], d = data[park.id];
  if (!here || !g || !d) return [];
  const me = [here.lat, here.lon];
  return d.rides.filter(r => r.status === "OPERATING" && typeof r.wait === "number" && g.pts[r.id])
    .map(r => { const m = distM(me, g.pts[r.id]); return { r, m, walk: walkMin(m), score: walkMin(m) + r.wait }; })
    .sort((a, z) => a.score - z.score || a.m - z.m).slice(0, n);
}

// ----- the map sheet
let mapOpen = false, lmap = null, pinLayer = null, meDot = null, meRing = null, watchId = null, mapPark = null, mapOpener = null;
let mapFocus = null, pinById = {}, followMe = true, nearAt = 0, nearPos = null;
const mapShow = { A: true, R: true, S: false };
async function openMap(park, focusId, opener) {
  park = park || herePark() || currentPark() || (isRest() && findRest(safeDecode(location.hash.slice(3))) || {}).park || PARKS[0];
  mapOpener = opener || document.activeElement;
  mapFocus = focusId || null; followMe = !focusId;
  if (!mapOpen) { try { if (history.state && history.state.sheet && !sheetOpen) history.replaceState({ map: 1 }, ""); else history.pushState({ map: 1 }, ""); } catch (e) { /* not available */ } }
  mapOpen = true;
  $("mapSheet").hidden = false;
  document.body.style.overflow = "hidden";
  updateFab();
  $("mapPark").value = park.id;
  $("mapClose").focus();
  setMapStatus("Loading the map…");
  let Lf;
  try { Lf = await loadLeaflet(); }
  catch (e) {
    setMapStatus(e.message + " ", gmapsLink(park.name));
    renderNear(park);
    return;
  }
  if (!mapOpen) return;
  if (!lmap) {
    lmap = Lf.map($("mapCanvas"), { zoomControl: true, attributionControl: true, maxZoom: 19 });
    Lf.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a>" }).addTo(lmap);
    pinLayer = Lf.layerGroup().addTo(lmap);
    lmap.on("dragstart", () => { followMe = false; });
  }
  lmap.invalidateSize();
  await drawPark(park);
  startWatch();
}
function setMapStatus(text, link) {
  const s = $("mapStatus"); s.textContent = text;
  if (link) s.appendChild(link);
}
const gmapsLink = (label, lat, lon) => {
  const a = el("a", "", lat ? "Walking directions in Google Maps" : "Open Google Maps instead");
  a.href = lat ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=walking`
    : "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("Walt Disney World " + label);
  a.target = "_blank"; a.rel = "noopener";
  return a;
};
async function drawPark(park) {
  mapPark = park;
  const b = PARK_BOX[park.id];
  // A brand-new map has no view yet, so it always gets one here (Leaflet can't add pins or zoom to "you" without it).
  if (!lmap._loaded || !(mapFocus || (followMe && herePark() === park))) lmap.fitBounds([[b[0], b[1]], [b[2], b[3]]]);
  let pts = {};
  try { pts = await ensureGeo(park); setMapStatus(""); }
  catch (e) { setMapStatus("Couldn’t load ride locations right now. Pull to refresh or try again in a minute."); }
  if (!mapOpen || mapPark !== park) return;   // closed or switched parks while loading
  drawPins(park, pts || {});
  placeMe();
  renderNear(park, true);
}
function pinIcon(cls, text) {
  return window.L.divIcon({ className: "", html: `<div class="pin ${cls}">${text}</div>`, iconSize: [34, 24], iconAnchor: [17, 12], popupAnchor: [0, -12] });
}
function drawPins(park, pts) {
  const Lf = window.L, d = data[park.id] || { rides: [], dining: [], shows: [] };
  pinLayer.clearLayers(); pinById = {};
  const add = (id, pt, cls, text, label, pop) => {
    const m = Lf.marker([pt[0], pt[1]], { icon: pinIcon(cls, text), title: label, alt: label, keyboard: true, riseOnHover: true });
    m.bindPopup(pop, { maxWidth: 260, autoPanPadding: [20, 20] });
    m.addTo(pinLayer); pinById[id] = m;
  };
  if (mapShow.A) d.rides.forEach(r => {
    const pt = pts[r.id]; if (!pt) return;
    const up = r.status === "OPERATING", w = up && typeof r.wait === "number" ? r.wait : null;
    const cls = !up ? "off" : w === null ? "na" : w <= 20 ? "w0" : w <= 45 ? "w1" : "w2";
    add(r.id, pt, cls, !up ? "–" : w === null ? "✓" : String(w), `${r.name}: ${!up ? statusText(r.status) : w === null ? "open, no wait posted" : w + " minute wait"}`, () => ridePop(park, r, pt));
  });
  if (mapShow.R) {
    const live = new Map(d.dining.map(r => [r.id, r]));
    Object.keys(pts).forEach(id => {
      const pt = pts[id]; if (pt[2] !== "R") return;
      const r = live.get(id) || { id, name: pt[3], status: "", avail: {} };
      add(id, pt, "food", "🍴", r.name, () => foodPop(park, r, pt));
    });
  }
  if (mapShow.S) {
    const times = new Map(d.shows.map(x => [x.id || norm(x.name), x]));
    Object.keys(pts).forEach(id => {
      const pt = pts[id]; if (pt[2] !== "S") return;
      const sh = times.get(id) || times.get(norm(pt[3]));
      add(id, pt, "show", "🎭", pt[3], () => showPop(pt, sh));
    });
  }
  if (mapFocus && pinById[mapFocus]) {
    const m = pinById[mapFocus];
    lmap.setView(m.getLatLng(), 18);
    m.openPopup();
    const ic = m.getElement(); if (ic && ic.firstChild) ic.firstChild.classList.add("focus");
  }
}
function popBox(title, meta) {
  const box = el("div", "map-pop");
  box.appendChild(el("b", "", title));
  if (meta) box.appendChild(el("div", "mp-meta", meta));
  const acts = el("div", "mp-acts"); box.appendChild(acts);
  return [box, acts];
}
function walkText(pt) {
  if (!here) return "";
  const m = distM([here.lat, here.lon], pt);
  return m > 3000 ? ` · ${(m / 1609).toFixed(1)} mi away` : ` · ${walkMin(m)} min walk`;
}
function ridePop(park, r, pt) {
  const up = r.status === "OPERATING";
  const bits = [!up ? statusText(r.status) : typeof r.wait === "number" ? `${r.wait} min wait` : "Open, no wait posted"];
  if (up && r.single !== null && r.single !== undefined) bits.push(`single rider ${r.single} min`);
  if (r.status === "DOWN") bits[0] = downText(r);
  const lt = llText(r), ht = hoursText(park, r);
  if (lt) bits.push("⚡ " + lt);
  if (ht) bits.push(ht);
  const [box, acts] = popBox(r.name, bits.join(" · ") + walkText(pt));
  if (up && r.upd && minsAgo(r.upd) >= 60) box.appendChild(el("div", "mp-meta", `Wait last changed ${durText(minsAgo(r.upd))} ago`));
  if (r.status === "DOWN") acts.appendChild(watchBtn(park, r, ""));
  const hist = el("button", "", "Wait history"); hist.type = "button";
  hist.onclick = () => openRide(park, r, hist);
  acts.append(hist, gmapsLink(r.name, pt[0], pt[1]));
  return box;
}
function foodPop(park, r, pt) {
  const w = r.avail && typeof r.avail[2] === "number" ? r.avail[2] : null;
  const meta = (r.status === "OPERATING" ? (w !== null ? `Walk-up wait ${w} min for 2` : "Open") : r.status ? statusText(r.status) : "Restaurant") + walkText(pt);
  const [box, acts] = popBox(r.name, meta);
  const pg = el("a", "", "Photos, menu & details"); pg.href = restHref(r);
  acts.append(pg, gmapsLink(r.name, pt[0], pt[1]));
  return box;
}
function showPop(pt, sh) {
  const now = Date.now(), next = sh ? sh.times.map(t => new Date(t)).filter(t => t.getTime() > now - 5 * 60e3).slice(0, 3) : [];
  const [box, acts] = popBox(pt[3], (next.length ? "Next: " + next.map(parkTime).join(", ") : "No more times posted today") + walkText(pt));
  acts.appendChild(gmapsLink(pt[3], pt[0], pt[1]));
  return box;
}
function placeMe() {
  if (!lmap || !here) return;
  const Lf = window.L, ll = [here.lat, here.lon];
  if (!meDot) {
    meRing = Lf.circle(ll, { radius: here.acc, color: "#2b7bff", weight: 1, fillOpacity: .12, interactive: false }).addTo(lmap);
    meDot = Lf.circleMarker(ll, { radius: 8, color: "#fff", weight: 3, fillColor: "#2b7bff", fillOpacity: 1 }).addTo(lmap).bindTooltip("You are here");
  } else { meDot.setLatLng(ll); meRing.setLatLng(ll).setRadius(here.acc); }
  const hp = herePark();
  if (hp && mapPark && hp.id !== mapPark.id && !mapFocus) { setMapStatus(`You’re in ${hp.name}. `); const sw = el("a", "", "Show that park"); sw.href = "#"; sw.onclick = e => { e.preventDefault(); $("mapPark").value = hp.id; followMe = true; drawPark(hp); }; $("mapStatus").appendChild(sw); }
  else if (!hp && mapPark) {
    const b = PARK_BOX[mapPark.id], m = distM(ll, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
    setMapStatus(`You’re about ${(m / 1609).toFixed(1)} miles from ${mapPark.name}. Waits are sorted by length until you’re inside.`);
  }
  if (followMe && hp && mapPark && hp.id === mapPark.id) lmap.setView(ll, lmap._loaded ? Math.max(lmap.getZoom(), 17) : 17);
}
function startWatch() {
  if (watchId !== null || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition(p => setHere(p), e => { if (mapOpen) setMapStatus(locErr(e)); },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
}
function stopWatch() { if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; } }
function onMapMove() {
  placeMe();
  // the list re-ranks after you've walked 25 m or every 30 s, not on every GPS jitter
  const pos = [here.lat, here.lon];
  if (!nearPos || distM(nearPos, pos) > 25 || Date.now() - nearAt > 30000) renderNear(mapPark);
}
function renderNear(park, force) {
  const box = $("mapNear"); if (!park) return;
  nearAt = Date.now(); nearPos = here ? [here.lat, here.lon] : null;
  box.innerHTML = "";
  const d = data[park.id], inside = herePark() === park;
  if (!d || !d.rides.some(r => r.status === "OPERATING")) { box.appendChild(el("p", "note", `${park.name} isn’t posting ride waits right now.`)); return; }
  const go = (id, label) => { const b = el("button", "near"); b.type = "button"; b.onclick = () => { const m = pinById[id]; if (m && lmap) { followMe = false; lmap.setView(m.getLatLng(), 18); m.openPopup(); } }; b.setAttribute("aria-label", label); return b; };
  if (inside && geo[park.id]) {
    box.appendChild(el("h3", "", "Best next rides from here"));
    bestFromHere(park, 6).forEach((x, i) => {
      const b = go(x.r.id, `${x.r.name}: ${x.walk} minute walk, ${x.r.wait} minute wait`);
      if (i === 0) b.classList.add("best");
      b.append(el("b", "", x.r.name), el("span", "", `${x.walk} min walk · ${x.r.wait} min wait`));
      box.appendChild(b);
    });
    const g = geo[park.id], me = [here.lat, here.lon];
    const food = d.dining.filter(r => r.status === "OPERATING" && g.pts[r.id]).map(r => ({ r, m: distM(me, g.pts[r.id]) })).sort((a, z) => a.m - z.m).slice(0, 3);
    if (food.length) {
      box.appendChild(el("h3", "", "Food nearby"));
      food.forEach(x => {
        const w = typeof x.r.avail[2] === "number" ? ` · walk-up ${x.r.avail[2]} min` : "";
        const b = go(x.r.id, `${x.r.name}: ${walkMin(x.m)} minute walk`);
        b.append(el("b", "", x.r.name), el("span", "", `${walkMin(x.m)} min walk${w}`));
        box.appendChild(b);
      });
    }
    box.appendChild(el("p", "note", "Ranked by walking time plus the posted wait. Walking times are estimates."));
  } else {
    box.appendChild(el("h3", "", "Shortest waits right now"));
    d.rides.filter(r => r.status === "OPERATING" && typeof r.wait === "number").sort((a, z) => a.wait - z.wait || (a.rank || 999) - (z.rank || 999)).slice(0, 6).forEach(r => {
      const b = go(r.id, `${r.name}: ${r.wait} minute wait`);
      b.append(el("b", "", r.name), el("span", "", `${r.wait} min wait`));
      box.appendChild(b);
    });
    box.appendChild(el("p", "note", here ? "Once you’re inside the park, this list ranks rides by walking time from you plus the wait."
      : "Tap Find me at the park and this list ranks rides by walking time from you plus the wait. Your location stays on your phone."));
  }
}
function closeMap(fromNav) {
  if (!mapOpen) return;
  mapOpen = false;
  stopWatch();
  if (lmap) lmap.closePopup();
  $("mapSheet").hidden = true;
  if (!sheetOpen) document.body.style.overflow = "";
  updateFab();
  if (!fromNav && history.state && history.state.map) { try { history.back(); } catch (e) { /* ignore */ } }
  if (!fromNav && mapOpener && document.contains(mapOpener)) mapOpener.focus();
}
PARKS.forEach(p => $("mapPark").appendChild(new Option(p.name, p.id)));
$("mapPark").addEventListener("change", () => { const p = PARKS.find(x => x.id === $("mapPark").value); mapFocus = null; followMe = herePark() === p; if (lmap) drawPark(p); else renderNear(p); });
$("mapClose").onclick = () => closeMap();
$("mapLocate").onclick = () => {
  setMapStatus("Finding you…");
  locateOnce().then(() => {
    const hp = herePark();
    followMe = true; mapFocus = null;
    if (hp && mapPark && hp.id !== mapPark.id) { $("mapPark").value = hp.id; drawPark(hp); }
    else { setMapStatus(""); placeMe(); renderNear(mapPark); if (lmap && !hp) lmap.setView([here.lat, here.lon], 15); }
    startWatch();
  }).catch(e => setMapStatus(locErr(e)));
};
document.querySelectorAll(".map-chip").forEach(c => c.addEventListener("click", () => {
  mapShow[c.dataset.k] = !mapShow[c.dataset.k];
  c.setAttribute("aria-pressed", String(mapShow[c.dataset.k]));
  if (mapPark && geo[mapPark.id] && lmap) drawPins(mapPark, geo[mapPark.id].pts);
}));
// Back button: a ride sheet opened from the map closes first, then the map.
window.addEventListener("popstate", () => { if (mapOpen && !sheetOpen && !(history.state && history.state.map)) closeMap(true); });
// capture phase: runs before the ride sheet's own Escape handler, so Escape closes only the top layer
window.addEventListener("keydown", e => { if (e.key === "Escape" && mapOpen && !sheetOpen) closeMap(); }, true);
// Live waits refreshed while the map is open: recolor the pins.
function refreshMapPins() { if (mapOpen && lmap && mapPark && geo[mapPark.id]) { drawPins(mapPark, geo[mapPark.id].pts); renderNear(mapPark); } }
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


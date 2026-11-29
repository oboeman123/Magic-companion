/* ---------- park directory (shop and dining listings) ----------
   This list is static, so it is fetched once per park, only when that park's page is opened, and kept for three days.
   It used to be re-downloaded for all four parks on every refresh, after the live waits, and held up the first paint. */
const DIR_KEY = "dwDirectory.v1", DIR_TTL = 3 * 864e5;
const directory = {}, dirBusy = {};
(function loadDirectoryCache() {
  try {
    const o = JSON.parse(localStorage.getItem(DIR_KEY) || "{}") || {};
    Object.keys(o).forEach(id => { if (o[id] && Date.now() - o[id].at < DIR_TTL) directory[id] = o[id]; });
  } catch (e) { /* no cache yet */ }
})();
function ensureDirectory(park) {   // returns a promise that settles when this park's directory is in (or failed)
  if (directory[park.id]) return Promise.resolve();
  if (dirBusy[park.id]) return dirBusy[park.id];
  return dirBusy[park.id] = request(`${BASE}/entity/${park.id}/children`, false)
    .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then(j => {
      storeGeo(park, j);   // the same answer carries every ride's map position
      const m = mapParkDirectory(j), slim = x => ({ id: x.id, name: x.name });
      directory[park.id] = { shops: m.shops.map(slim), dining: m.dining.map(slim), at: Date.now() };
      const keep = {};   // an empty answer is kept for this visit only, so a bad response isn't remembered for days
      Object.keys(directory).forEach(id => { if (directory[id].shops.length || directory[id].dining.length) keep[id] = directory[id]; });
      try { localStorage.setItem(DIR_KEY, JSON.stringify(keep)); } catch (e) { /* storage unavailable */ }
    })
    .catch(() => { /* the sections show their empty note; the next visit tries again */ })
    .finally(() => { delete dirBusy[park.id]; const p = currentPark(); if (p && p.id === park.id) fillParkExtras(p); });
}

async function loadAll() {
  if (loading) return;
  loading = true;
  const btn = $("refresh");
  btn.disabled = true; btn.classList.add("spin");
  stamp();
  try {
    // Weather and park hours load alongside the live waits and repaint their own part when they land,
    // so the waits no longer sit behind the slowest of the three.
    // Weather barely moves in 10 minutes, so a fresh copy is reused (Open-Meteo rate-limits busy shared networks such as park Wi-Fi).
    // Neither weather nor hours holds up the "updated" stamp or the Refresh button any more: the button used to keep spinning
    // for up to 15 s after the waits were on screen whenever the weather service was slow.
    // The forecast is reused for 45 minutes (NWS updates about hourly; Open-Meteo, the fallback, rate-limits busy networks).
    loadForecast().then(() => { predTouch(); if (isGlance()) { renderWeather(); renderGlance(); } else if (isGo()) renderGo(); else if (isCalendar()) renderCalendar(); });
    const todayKey = dateKey(new Date());
    // today, tomorrow and the coming week (Should I go? compares today with the next six days)
    ensureMonths([todayKey, addDays(todayKey, 1), addDays(todayKey, 7)], true).then(() => {
      predTouch();
      if (isGlance()) { renderHours(); renderGlance(); } else if (isShows()) { renderDayHours(); renderDay(); } else if (isGo()) renderGo(); else if (isCalendar()) renderCalendar();
    });
    const res = await Promise.allSettled(PARKS.map(p => fetchLive(p.id)));
    // a park ThemeParks.wiki could not answer for: Queue-Times through our Netlify function, when this host has it
    const fallback = await qtFallbacks(res);
    let ok = 0, firstErr = null;
    res.forEach((r, i) => {
      const id = PARKS[i].id, prev = data[id];
      try {
        if (r.status !== "fulfilled") throw r.reason;
        if (!r.value || typeof r.value !== "object") throw new Error("The API sent an unexpected response.");
        const shows = mapShows(r.value);
        recordShows(id, shows);
        data[id] = { rides: mapRides(r.value, id), dining: mapDining(r.value), shows, err: null };
        trackDowns(PARKS[i], data[id].rides);
        recordWaits(PARKS[i], data[id].rides);   // today's wait history: live crowd correction, ride trends, hourly bars
        ok++;
      } catch (e) {
        if (fallback[i]) {
          data[id] = { rides: fallback[i], dining: prev ? prev.dining : [], shows: prev ? prev.shows : [], err: null, src: "qt" };
          trackDowns(PARKS[i], data[id].rides); recordWaits(PARKS[i], data[id].rides); ok++;
          return;
        }
        const msg = friendly(e);
        firstErr = firstErr || msg;
        data[id] = { rides: prev ? prev.rides : [], dining: prev ? prev.dining : [], shows: prev ? prev.shows : [], err: msg };
      }
    });
    saveLog();
    if (ok) { fetchedAt = new Date(); saveLiveCache(); saveWaitLog(); predTouch(); qtCrossCheck(); }
    allFailed = ok ? null : firstErr;
    // Live waits are on screen now. The trip planner doesn't use live data, so it is left alone and a refresh never
    // wipes a form you are filling in.
    if (!isPlanner()) refreshLivePage();
    refreshMapPins();
    if (!mapOpen) autoLocate();   // only when location was already allowed; never prompts
    // (It also used to stamp "updated" when every park failed but the weather loaded, which made old waits look current.)
  } finally {
    // Always release the button, even if something above threw.
    loading = false;
    btn.disabled = false; btn.classList.remove("spin");
    stamp();
  }
}


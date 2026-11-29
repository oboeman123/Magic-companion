/* ---------- weather forecast (adapter for MC.wx) ----------
   Primary: the National Weather Service gridpoint forecast (api.weather.gov, public domain, works from browsers).
   The grid point (MLB/20,61) is saved; on a 404 it is looked up again from /points/28.3852,-81.5639.
   Fallback: Open-Meteo (rate-limited on busy shared networks such as park Wi-Fi, so a refusal is expected and quiet).
   The parsed forecast is cached for 45 minutes, and the last good copy is kept for up to two days so the tiles still
   paint offline (past hours are simply ignored). Active NWS alerts (heat, severe storms, tropical) are checked every
   10 minutes. Raw HTTP errors are never shown: the tile says the weather is unavailable and keeps the last good copy. */
MC.wx.setClimo(CLIMO);
const WXF_KEY = "magicCompanion.wxf.v1", WXF_TTL = 45 * 60e3, WXF_KEEP = 48 * 3600e3;
const NWS_GRID_KEY = "magicCompanion.nwsGrid.v1", NWS_GRID_DEFAULT = "https://api.weather.gov/gridpoints/MLB/20,61";
const NWS_POINT = `https://api.weather.gov/points/${MC.wx.LAT},${MC.wx.LON}`;
const NWS_ALERTS = `https://api.weather.gov/alerts/active?point=${MC.wx.LAT},${MC.wx.LON}`;
const OM_URL = `https://api.open-meteo.com/v1/forecast?latitude=${MC.wx.LAT}&longitude=${MC.wx.LON}` +
  "&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,cloud_cover,precipitation_probability,precipitation,weather_code," +
  "wind_speed_10m,wind_gusts_10m,uv_index,shortwave_radiation,cape&temperature_unit=fahrenheit&wind_speed_unit=mph" +
  "&precipitation_unit=inch&timezone=America%2FNew_York&timeformat=unixtime&forecast_days=8";
const wxf = { fc: null, at: 0, hours: [], err: null, alerts: [], alertsAt: 0, busy: null, memo: null };
(function loadWxfCache() {
  try {
    const c = JSON.parse(localStorage.getItem(WXF_KEY) || "null");
    if (c && c.fc && Date.now() - c.at < WXF_KEEP) setForecast(c.fc, c.at);
    if (c && Array.isArray(c.alerts) && Date.now() - (c.alertsAt || 0) < 3 * 3600e3) { wxf.alerts = c.alerts.filter(a => !a.ends || a.ends > Date.now()); wxf.alertsAt = c.alertsAt; }
  } catch (e) { /* no cache yet */ }
})();
function setForecast(fc, at) {
  wxf.fc = fc; wxf.at = at; wxf.memo = null;
  wxf.hours = MC.wx.scoreHours(fc);
  const cur = MC.wx.current(wxf.hours, Date.now());
  if (cur) { wx = cur; wxAt = at; }
}
function saveWxf() {
  try { localStorage.setItem(WXF_KEY, JSON.stringify({ at: wxf.at, fc: wxf.fc, alerts: wxf.alerts, alertsAt: wxf.alertsAt })); } catch (e) { /* storage full */ }
}
async function getJsonQuiet(url) {
  const res = await request(url, false);
  if (!res.ok) { const e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
  return res.json();
}
async function fetchNws() {
  let grid = NWS_GRID_DEFAULT;
  try { grid = localStorage.getItem(NWS_GRID_KEY) || grid; } catch (e) { /* default */ }
  let j;
  try { j = await getJsonQuiet(grid); }
  catch (e) {
    if (e.status === 404 || e.status === 410) {             // the grid moved: ask /points where it is now
      const pt = await getJsonQuiet(NWS_POINT);
      grid = pt && pt.properties && pt.properties.forecastGridData;
      if (!grid) throw e;
      try { localStorage.setItem(NWS_GRID_KEY, grid); } catch (x) { /* fine */ }
      j = await getJsonQuiet(grid);
    } else if (e.status >= 500) { await sleep(800); j = await getJsonQuiet(grid); }   // NWS has brief 5xx hiccups
    else throw e;
  }
  return MC.wx.nwsToHourly(j);
}
async function fetchOpenMeteo() { return MC.wx.omToHourly(await getJsonQuiet(OM_URL)); }
async function fetchAlerts() {
  const j = await getJsonQuiet(NWS_ALERTS);
  return ((j && j.features) || []).map(f => f.properties || {}).filter(p => p.event && p.status !== "Test" && !/Statement$/.test(p.messageType || "")).map(p => {
    const ends = Date.parse(p.ends || p.expires || "") || null;
    return { event: p.event, headline: p.headline || p.event, severity: p.severity || "", ends, endsText: ends ? parkTime(new Date(ends)) : "",
      text: String(p.description || "").replace(/\s+/g, " ").slice(0, 400), instruction: String(p.instruction || "").replace(/\s+/g, " ").slice(0, 300) };
  }).sort((a, b) => ["Extreme", "Severe", "Moderate", "Minor"].indexOf(a.severity) - ["Extreme", "Severe", "Moderate", "Minor"].indexOf(b.severity));
}
// Refresh the forecast (if older than 45 minutes) and the alerts (if older than 10). Resolves when both settle.
function loadForecast(force) {
  if (wxf.busy) return wxf.busy;
  const needFc = force || !wxf.fc || Date.now() - wxf.at > WXF_TTL, needAl = force || Date.now() - wxf.alertsAt > 10 * 60e3;
  if (!needFc && !needAl) return Promise.resolve();
  wxf.busy = (async () => {
    const jobs = [];
    if (needFc) jobs.push((async () => {
      let fc = null;
      try { fc = await fetchNws(); } catch (e) { /* fall back below */ }
      if (!fc) try { fc = await fetchOpenMeteo(); } catch (e) { /* 429 is expected on shared networks */ }
      if (fc && fc.rows.length) { setForecast(fc, Date.now()); wxf.err = null; }
      else wxf.err = wxf.fc ? null : "The forecast is unavailable right now.";
    })());
    if (needAl) jobs.push(fetchAlerts().then(a => { wxf.alerts = a; wxf.alertsAt = Date.now(); }).catch(() => { /* keep the last alerts */ }));
    await Promise.all(jobs);
    wxErr = wx ? null : wxf.err;
    saveWxf();
  })().finally(() => { wxf.busy = null; });
  return wxf.busy;
}
// The resort's park day for a date (earliest opening to latest closing across the four parks), default 9 AM-9 PM.
function resortHours(key) {
  let o = null, c = null;
  PARKS.forEach(p => { const s = schedFor(p, key); if (s && s.open != null) { o = o == null ? s.open : Math.min(o, s.open); c = c == null ? s.close : Math.max(c, s.close); } });
  return o == null ? null : { open: o, close: c };
}
// Daily outlook for every forecast date from today (memoised until the forecast or the hours change).
function wxOutlook() {
  if (!wxf.hours.length) return [];
  const today = dateKey(new Date()), stamp = wxf.at + "|" + schedStamp() + "|" + today;
  if (wxf.memo && wxf.memo.stamp === stamp) return wxf.memo.days;
  const keys = [...new Set(wxf.hours.map(h => h.key))].filter(k => k >= today), ph = {};
  keys.forEach(k => { const h = resortHours(k); if (h) ph[k] = h; });
  const days = MC.wx.outlook(wxf.hours, wxf.fc, ph, today);
  wxf.memo = { stamp, days };
  return days;
}
// One date: the forecast if it covers the date, otherwise the climatology for it.
function wxDay(key) { return wxOutlook().find(d => d.date === key) || MC.wx.climoDay(key, resortHours(key)); }
// Weather for the rest of a park's day (for Should I go? and Best park): {rain, thunder, feelsMax, clearsAt, startsAt}
function wxRest(key, fromHour, toHour) { return wxf.hours.length ? MC.wx.restOfDay(wxf.hours, key, fromHour, toHour) : null; }
const WX_ICON = { storm: "⛈️", rain: "🌧️", showers: "🌦️", cloud: "☁️", partly: "⛅", sun: "☀️", "clear-night": "🌙" };
function wxIcon(name, label) {
  const s = el("span", "wx-ico wx-ico-" + (name || "partly"), WX_ICON[name] || "⛅");
  s.setAttribute("role", "img"); s.setAttribute("aria-label", label || ({ storm: "Storms", rain: "Rain", showers: "Showers", cloud: "Cloudy", partly: "Partly cloudy", sun: "Sunny", "clear-night": "Clear" })[name] || "Weather");
  return s;
}

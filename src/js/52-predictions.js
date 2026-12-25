/* ---------- predictions: the glue between live data, park schedules, the forecast and the models ----------
   MC.crowd (05) forecasts each park-day's crowd level 1-10 from the schedule (hours, party nights, Early Entry,
   Extended Evening), the event calendar (school breaks, holidays, runDisney...), Lightning Lane prices and the weather.
   During the day it is corrected live from the waits this app has seen today ("running 22% quieter than forecast").
   MC.rides (06) turns that into hourly waits for every ride. Everything here is plain data plumbing: no maths. */
MC.crowd.setPriors(CROWD_PRIORS);
MC.rides.setCurves(RIDE_CURVES);
const parkByKey = k => PARKS.find(p => p.key === k);
let predVersion = 0;
const fcMemo = new Map();
// Something the predictions depend on changed (live waits, hours, the forecast): drop the memoised answers.
function predTouch() { predVersion++; fcMemo.clear(); }
const schedStamp = () => predVersion;
// Park-local time now as a decimal hour (13.5 = 1:30 PM).
function nowHour() { const t = hmOf(new Date()); return +t.slice(0, 2) + (+t.slice(3, 5)) / 60; }
const hourOfIso = iso => { const t = hmOf(new Date(iso)); return +t.slice(0, 2) + (+t.slice(3, 5)) / 60; };

/* ----- schedule for one park-day -----
   undefined = that month isn't loaded yet; null = loaded, but no regular hours that day (closed or not published) */
function schedFor(park, ds) {
  const rec = monthRec(park.id, ds);
  if (!rec || !rec.days) return undefined;
  const entries = rec.days[ds];
  if (!entries) return null;
  const s = MC.crowd.fromTpwSchedule(entries, ds);
  if (!s) return null;
  const open = hourOfIso(s.open);
  let close = hourOfIso(s.close); if (close <= open) close += 24;
  return { sched: s, open, close, closeHour: Math.floor(close) % 24, openMs: Date.parse(s.open), closeMs: Date.parse(s.close) };
}
// Lightning Lane Multi Pass prices by date (posted about three weeks ahead): {date: dollars}
function llPriceMap(park) {
  const out = {};
  Object.entries(llDays(park)).forEach(([d, x]) => { if (typeof x.multi === "number") out[d] = x.multi; });
  return out;
}
function crowdInputs(park, ds) {
  const today = dateKey(new Date()), s = schedFor(park, ds), inp = { events: EVENTS, today };
  if (s) {
    inp.schedule = s.sched;
    const prices = llPriceMap(park);
    if (prices[ds] != null) { const med = MC.crowd.llMedian10(prices, ds); if (med) inp.ll = { multi: prices[ds], median10: med }; }
  }
  const w = wxf.hours.length ? MC.wx.dayInput(wxOutlook().find(d => d.date === ds)) : null;
  if (w) inp.weather = w;
  return inp;
}
// The nightly pipeline's forecast for a park-day (data/forecast.json), when it is recent enough to trust: it carries
// last year's history and the Queue-Times blend, which this page cannot compute. Older than 4 days: ignored.
function bakedForecast(park, ds) {
  if (!FORECAST || !FORECAST.days || !FORECAST.issued) return null;
  const age = Math.round((Date.parse(dateKey(new Date()) + "T12:00:00Z") - Date.parse(FORECAST.issued + "T12:00:00Z")) / 864e5);
  if (age < 0 || age > 4) return null;
  const d = FORECAST.days[ds]; return d && d[park.key] && d[park.key].lv != null ? d[park.key] : null;
}
// The day-ahead crowd forecast for a park-day (MC.crowd.dayForecast), memoised. Uses the baked nightly forecast when
// present (plus this page's weather), and computes it here otherwise.
function crowdForecast(park, ds) {
  const k = park.key + "|" + ds;
  if (!fcMemo.has(k)) {
    const inp = crowdInputs(park, ds), b = bakedForecast(park, ds);
    if (b) inp.baked = b;
    fcMemo.set(k, MC.crowd.dayForecast(park.key, ds, inp));
  }
  return fcMemo.get(k);
}

/* ----- today's waits, as this app saw them (kept in this browser for the day) -----
   {date, parks: {mk: {t: [epoch ms...], r: {first 8 chars of ride id: [wait or null, one per t]}}}}
   A sample is kept at most every 4 minutes, so a full day is ~200 samples per park. */
const WAITS_KEY = "magicCompanion.waits.v1";
let waitLog = { date: "", parks: {} }, waitDirty = false;
try { const o = JSON.parse(localStorage.getItem(WAITS_KEY) || "null"); if (o && o.date === dateKey(new Date()) && o.parks) waitLog = o; } catch (e) { /* none yet */ }
function recordWaits(park, rides, at) {
  const now = at || Date.now(), today = dateKey(new Date(now));
  if (waitLog.date !== today) waitLog = { date: today, parks: {} };
  const L = waitLog.parks[park.key] = waitLog.parks[park.key] || { t: [], r: {} };
  const timed = rides.filter(r => r.status === "OPERATING" && typeof r.wait === "number");
  if (timed.length < 3) return;                                        // closed (or the feed is empty): nothing to learn
  if (L.t.length && now - L.t[L.t.length - 1] < 4 * 60e3) return;
  // the feed is stale when nothing changed for 45+ minutes while the park is open: don't record frozen waits
  const newest = Math.max(0, ...rides.map(r => r.upd || 0));
  if (newest && now - newest > 45 * 60e3) return;
  const idx = L.t.length; L.t.push(now);
  timed.forEach(r => { const k = String(r.id).slice(0, 8), a = L.r[k] = L.r[k] || []; while (a.length < idx) a.push(null); a.push(r.wait); });
  // temporarily down rides are logged as -1 so the park average can stand in their usual wait (see parkSamples)
  rides.filter(r => r.status === "DOWN").forEach(r => { const k = String(r.id).slice(0, 8), a = L.r[k] = L.r[k] || []; while (a.length < idx) a.push(null); a.push(-1); });
  waitDirty = true;
}
function saveWaitLog() {
  if (!waitDirty) return;
  waitDirty = false;
  try { localStorage.setItem(WAITS_KEY, JSON.stringify(waitLog)); }
  catch (e) {   // storage full: keep the newer half of the day
    Object.values(waitLog.parks).forEach(L => { const cut = Math.floor(L.t.length / 2); L.t = L.t.slice(cut); Object.keys(L.r).forEach(k => { L.r[k] = L.r[k].slice(cut); }); });
    try { localStorage.setItem(WAITS_KEY, JSON.stringify(waitLog)); } catch (x) { /* give up quietly */ }
  }
}
function rideSamples(park, rideId) {
  const L = waitLog.date === dateKey(new Date()) && waitLog.parks[park.key]; if (!L) return [];
  const a = L.r[String(rideId).slice(0, 8)] || [];
  return L.t.map((t, i) => ({ t, wait: a[i] == null || a[i] < 0 ? null : a[i] })).filter(x => x.wait != null);
}
// Hourly means of what was seen: [{hour, wait, weight (hours of data, 0.25-1)}]
function hourMeans(samples) {
  const by = {};
  samples.forEach(s => { const h = +hmOf(new Date(s.t)).slice(0, 2); (by[h] = by[h] || []).push(s); });
  return Object.keys(by).map(Number).sort((a, b) => a - b).map(h => {
    const xs = by[h], spanMin = (xs[xs.length - 1].t - xs[0].t) / 60e3;
    return { hour: h, wait: Math.round(xs.reduce((a, x) => a + x.wait, 0) / xs.length), weight: Math.max(0.25, Math.min(1, (spanMin + 10) / 60)), n: xs.length };
  });
}
// Park-wide average wait at each sample time (rides operating with a posted wait). A ride that is temporarily down
// counts at its usual wait for that hour, scaled by how busy the running rides are versus their usual: its line moved
// to the other rides, the park did not get quieter (Rise of the Resistance down at HS, Dec 25 2026).
function parkSamples(park) {
  const L = waitLog.date === dateKey(new Date()) && waitLog.parks[park.key]; if (!L) return [];
  const di = rideDayInfo(park, waitLog.date), dt = di ? MC.rides.dayType(di.closeHour) : "*";
  const d = data[park.id], ids = {}; (d && !d.err ? d.rides : []).forEach(r => { ids[String(r.id).slice(0, 8)] = r.id; });
  return L.t.map((t, i) => {
    const hr = nowHourOf(t), up = [], down = [];
    Object.keys(L.r).forEach(k => { const v = L.r[k][i]; if (v == null) return; (v < 0 ? down : up).push([k, v]); });
    if (up.length < 3) return null;
    let sum = up.reduce((a, x) => a + x[1], 0), n = up.length;
    const fill = parkDownFill(park, up, down, ids, hr, dt);
    return { t, hour: hr, wait: (sum + fill.sum) / (n + fill.n) };
  }).filter(Boolean);
}
// {sum, n} of stand-in waits for down rides: usual wait at this hour x (running rides' posted / their usual).
function parkDownFill(park, up, down, ids, hour, dt) {
  if (!down.length) return { sum: 0, n: 0 };
  const usual = k => ids[k] ? MC.rides.usual(ids[k], park.code, hour, dt) : null;
  let so = 0, su = 0;
  up.forEach(([k, v]) => { const u = usual(k); if (u != null && u >= 1) { so += v; su += u; } });
  if (su < 20) return { sum: 0, n: 0 };
  const r = Math.max(0.35, Math.min(2.8, so / su));
  let sum = 0, n = 0;
  down.forEach(([k]) => { const u = usual(k); if (u != null && u >= 5) { sum += u * r; n++; } });
  return { sum, n };
}
const nowHourOf = t => { const s = hmOf(new Date(t)); return +s.slice(0, 2) + (+s.slice(3, 5)) / 60; };

/* ----- today's crowd for a park, live-corrected while it is open ----- */
function parkOpenNow(park, now) {
  const s = schedFor(park, dateKey(new Date())); if (!s) return false;
  const t = now == null ? Date.now() : now;
  return t >= s.openMs && t < s.closeMs;
}
function crowdLive(park) {
  const today = dateKey(new Date()), fc = crowdForecast(park, today), s = schedFor(park, today);
  if (!s || !parkOpenNow(park)) return null;
  const now = nowHour(), d = data[park.id];
  if (now - s.open < 0.75) return null;   // the first 45 minutes say little: waits are still ramping up
  let obs = parkSamples(park).filter(x => x.hour >= s.open - 0.1);
  const timed = d && !d.err ? d.rides.filter(r => r.status === "OPERATING" && typeof r.wait === "number") : [];
  if (obs.length < 2 || obs[obs.length - 1].hour - obs[0].hour < 0.5) {
    // only a snapshot so far: let the current average stand for the last half hour
    if (timed.length < 5 || (fetchedAt && Date.now() - fetchedAt.getTime() > 45 * 60e3)) return null;
    const ids = {}; d.rides.forEach(r => { ids[String(r.id).slice(0, 8)] = r.id; });
    const fill = parkDownFill(park, timed.map(r => [String(r.id).slice(0, 8), r.wait]), d.rides.filter(r => r.status === "DOWN").map(r => [String(r.id).slice(0, 8)]), ids, now, MC.rides.dayType(s.closeHour));
    obs = { mean: (timed.reduce((a, r) => a + r.wait, 0) + fill.sum) / (timed.length + fill.n), fromHour: Math.max(s.open, now - 0.5) };
  }
  return MC.crowd.liveCorrect(fc, obs, now);
}
// {fc, live, level, word, value, conf: {word, note}, liveText}
function crowdToday(park) {
  const today = dateKey(new Date()), k = park.key + "|live|" + today;
  if (fcMemo.has(k)) return fcMemo.get(k);
  const fc = crowdForecast(park, today), live = crowdLive(park), L = live && live.live ? live : null;
  let conf = { word: fc.confidence.word, note: confidenceNote(fc) };
  if (L && L.weight >= 0.5) conf = { word: "Good", note: "Tuned to today’s waits. In tests, the average wait by 11 AM ranked busy and quiet days correctly with a correlation of about 0.9." };
  else if (L && L.weight >= 0.25) conf = { word: "Fair", note: "Partly tuned to today’s waits so far." };
  const r = { fc, live: L, level: L ? L.level : fc.level, word: L ? L.word : fc.word, value: L ? L.value : fc.value, conf, liveText: L ? L.text : null };
  fcMemo.set(k, r);
  return r;
}
function confidenceNote(fc) {
  const c = fc.confidence;
  if (c.hitWithin1 == null) return "Not measured yet.";
  return `In a test over Aug 2025–Nov 2026 the forecast landed within one level ${Math.round(c.hitWithin1 * 100)}% of the time at this range.`;
}

/* ----- rides ----- */
function rideDayInfo(park, ds) { const s = schedFor(park, ds); return s ? { open: s.open, close: s.close, closeHour: s.closeHour } : null; }
// Hourly prediction for a ride on a date (today: live-tuned when the park is open). Null without hours or history.
function ridePrediction(park, ride, ds) {
  const today = dateKey(new Date()); ds = ds || today;
  const di = rideDayInfo(park, ds);
  if (!di || !MC.rides.has(ride.id, park.code)) return null;
  const fc = crowdForecast(park, ds), factor = MC.rides.dayFactor(park.code, fc.value, di);
  const isToday = ds === today, now = isToday ? nowHour() : null, openNow = isToday && parkOpenNow(park);
  let pred = MC.rides.predictDay(ride.id, park.code, di, factor, { tpwForecast: isToday ? ride.fc : null, now });
  let phase = isToday ? "today" : "plan", actual = [], ratio = null;
  if (openNow) {
    const ct = crowdToday(park), parkRatio = ct.live ? ct.live.value / fc.value : 1;
    actual = hourMeans(rideSamples(park, ride.id)).filter(a => a.hour >= Math.floor(di.open));
    const lc = MC.rides.liveCorrect(pred, actual, parkRatio, now);
    pred = lc.pred; ratio = lc.ratio;
    if (lc.live) phase = "live";
  }
  const current = openNow && ride.status === "OPERATING" && typeof ride.wait === "number" ? ride.wait : null;
  const best = MC.rides.bestTimes(pred, { now: openNow ? now : null, current });
  return { pred, actual, best, phase, ratio, now: isToday ? now : null, openNow, current, dayInfo: di, factor, conf: MC.rides.confidence(ride.id, park.code, phase), date: ds };
}
// "−12 vs usual": the posted wait against this ride's usual wait at this hour on days like today.
function rideVsUsual(park, ride) {
  if (ride.status !== "OPERATING" || typeof ride.wait !== "number" || !parkOpenNow(park)) return null;
  const di = rideDayInfo(park, dateKey(new Date())); if (!di) return null;
  const u = MC.rides.usual(ride.id, park.code, nowHour(), MC.rides.dayType(di.closeHour));
  if (u == null || u < 5) return null;
  return { usual: u, delta: ride.wait - u };
}
function rideTrend(park, ride) {
  if (ride.status !== "OPERATING" || typeof ride.wait !== "number") return null;
  const s = rideSamples(park, ride.id);
  if (!s.length || s[s.length - 1].wait !== ride.wait) s.push({ t: Date.now(), wait: ride.wait });
  const t = MC.rides.trend(s, Date.now());
  return t.known ? t : null;
}

/* ----- best park ----- */
const HEADLINER_RANK = 25;
// {ds, now, bp (MC.crowd.bestPark result), today: per-park crowdToday} for today, or tomorrow once every park has closed.
function bestParkNow() {
  const today = dateKey(new Date()), now = nowHour();
  const openLater = PARKS.filter(p => { const s = schedFor(p, today); return s && Date.now() < s.closeMs - 90 * 60e3; });
  const planning = !openLater.length && PARKS.every(p => schedFor(p, today) !== undefined);
  const ds = planning ? addDays(today, 1) : today, per = {}, weather = {}, down = {};
  PARKS.forEach(p => {
    const s = schedFor(p, ds); if (!s) return;
    if (planning) per[p.key] = { fc: crowdForecast(p, ds) };
    else { const ct = crowdToday(p); per[p.key] = { fc: ct.fc, live: ct.live }; }
    const w = wxRest(ds, planning ? s.open : Math.max(now, s.open), s.close);
    if (w) weather[p.key] = w;
    const d = data[p.id];
    if (!planning && d && !d.err) down[p.key] = d.rides.filter(r => r.status === "DOWN" && r.rank && r.rank <= HEADLINER_RANK).length;
  });
  if (!Object.keys(per).length) return { ds, now: planning ? null : now, bp: null, planning };
  const bp = MC.crowd.bestPark(ds, per, { now: planning ? null : now, weather, down });
  return { ds, now: planning ? null : now, bp, planning, per, weather, down };
}

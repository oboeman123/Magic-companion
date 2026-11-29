/* ---------- park time, schedules and the saved showtime log ---------- */
const TZ = "America/New_York";          // all park times are shown in Orlando time
const LOG_KEY = "dwShowLog.v1";
const pad2 = n => String(n).padStart(2, "0");
const keyFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const hmFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const parts = (f, d) => { const o = {}; f.formatToParts(d).forEach(x => { o[x.type] = x.value; }); return o; };
const dateKey = d => { const p = parts(keyFmt, d); return `${p.year}-${p.month}-${p.day}`; };
const hmOf = d => { const p = parts(hmFmt, d); return `${p.hour === "24" ? "00" : p.hour}:${p.minute}`; };
// toLocale…String(options) builds a brand-new formatter on every call; these are built once and reused.
const parkTimeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const parkTime = d => parkTimeFmt.format(d);
const utcMs = k => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
const dayDiff = (a, b) => Math.round((utcMs(b) - utcMs(a)) / 864e5);
const addDays = (k, n) => new Date(utcMs(k) + n * 864e5).toISOString().slice(0, 10);
const longDateFmt = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const dayAriaFmt = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const longDate = k => longDateFmt.format(new Date(utcMs(k)));
function fmtHM(t) {
  const [h, m] = t.split(":").map(Number);
  return { n: `${h % 12 || 12}:${pad2(m)}`, u: h >= 12 ? "PM" : "AM" };
}
const KIND = { parade: "Parade", show: "Show", fire: "Fireworks" };

// showLog[YYYY-MM-DD][parkId][show name] = ["20:00", ...]  (park time, saved in this browser)
// The log can hold two years of showtimes. It is only written back when something actually changed
// (it used to be re-serialised and saved on every refresh).
let logDirty = false;
let showLog = loadLog();
function loadLog() {
  try {
    const log = JSON.parse(localStorage.getItem(LOG_KEY) || "{}") || {};
    const oldest = addDays(dateKey(new Date()), -730);
    Object.keys(log).forEach(k => { if (k < oldest) { delete log[k]; logDirty = true; } });
    return log;
  } catch (e) { return {}; }
}
function saveLog() {
  if (!logDirty) return;
  logDirty = false;
  try { localStorage.setItem(LOG_KEY, JSON.stringify(showLog)); } catch (e) { /* storage unavailable */ }
}
function recordShows(parkId, shows) {
  shows.forEach(s => s.times.forEach(iso => {
    const d = new Date(iso);
    if (isNaN(d)) return;
    const k = dateKey(d), t = hmOf(d);
    const day = showLog[k] = showLog[k] || {};
    const pk = day[parkId] = day[parkId] || {};
    const arr = pk[s.name] = pk[s.name] || [];
    if (!arr.includes(t)) { arr.push(t); logDirty = true; }
  }));
}
// Cheap "is there anything saved for this date?" for the calendar dots. dayShows() builds every item just to count them.
function hasRecorded(key) {
  const rec = showLog[key];
  return !!rec && PARKS.some(p => { const pk = rec[p.id]; return !!pk && Object.keys(pk).some(n => pk[n].length); });
}

const sched = {};   // "parkId|YYYY-MM" -> { days: { "YYYY-MM-DD": [entries] }, err, p }
const fetchRes = requestRetry;
const SCHED_TTL = 10 * 60 * 1000;   // park hours rarely change, so Refresh reuses a copy under 10 minutes old
function loadMonth(parkId, y, m, force) {
  const k = `${parkId}|${y}-${pad2(m + 1)}`;
  const c = sched[k];
  if (c && c.busy) return c.p;                                                   // already on its way: don't start a twin
  if (c && !c.err && (!force || Date.now() - c.at < SCHED_TTL)) return c.p;
  const rec = { days: c && c.days ? c.days : null, err: null, busy: true, at: 0 };
  rec.p = (async () => {
    try {
      let res = await fetchRes(`${BASE}/entity/${parkId}/schedule/${y}/${pad2(m + 1)}`);
      if (!res.ok && res.status !== 429) res = await fetchRes(`${BASE}/entity/${parkId}/schedule`);   // fallback: upcoming days
      if (res.status === 429) throw new Error("The park-hours service is busy. Try again in a minute.");
      if (!res.ok) throw new Error("Park hours aren’t available right now. They’ll load on the next refresh.");
      const j = await res.json();
      const days = {}, prefix = `${y}-${pad2(m + 1)}`;
      (j.schedule || []).forEach(s => {
        if (!s.date || !s.date.startsWith(prefix)) return;
        (days[s.date] = days[s.date] || []).push(s);
      });
      rec.days = days;
      saveSched();
    } catch (e) { rec.err = friendly(e); if (rec.days) rec.err = null; }   // a failed refresh keeps the hours already on hand
    finally { rec.busy = false; rec.at = Date.now(); }
  })();
  sched[k] = rec;
  return rec.p;
}
// Park hours are saved too, so the hours cards paint at once on the next visit (they are re-checked after SCHED_TTL).
const SCHED_KEY = "magicCompanion.sched.v1";
function saveSched() {
  const keep = {}, month = dateKey(new Date()).slice(0, 7);
  Object.keys(sched).forEach(k => { const r = sched[k]; if (r.days && k.slice(-7) >= month) keep[k] = { days: r.days, at: Date.now() }; });
  try { localStorage.setItem(SCHED_KEY, JSON.stringify(keep)); } catch (e) { /* storage unavailable */ }
}
(function loadSchedCache() {
  try {
    const o = JSON.parse(localStorage.getItem(SCHED_KEY) || "{}") || {}, month = dateKey(new Date()).slice(0, 7);
    Object.keys(o).forEach(k => {
      // at:0 marks it stale, so the first refresh still fetches fresh hours; until then the saved ones are shown
      if (o[k] && o[k].days && k.slice(-7) >= month && Date.now() - o[k].at < 864e5) sched[k] = { days: o[k].days, err: null, busy: false, at: 0, p: Promise.resolve() };
    });
  } catch (e) { /* no cache yet */ }
})();
function ensureMonths(keys, force) {
  const ps = [], seen = new Set();
  keys.forEach(k => {
    const month = k.slice(0, 7);
    if (seen.has(month)) return;          // today and tomorrow are usually the same month: one request per park, not two
    seen.add(month);
    PARKS.forEach(p => ps.push(loadMonth(p.id, +k.slice(0, 4), +k.slice(5, 7) - 1, force)));
  });
  return Promise.all(ps);
}
const monthRec = (parkId, key) => sched[`${parkId}|${key.slice(0, 7)}`] || null;


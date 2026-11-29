/* Queue-Times.com (park ids MK 6, EPCOT 5, HS 7, AK 8), used with the owner's permission:
 *   - Real Time API  https://queue-times.com/parks/{id}/queue_times.json   (free; the app must show
 *     "Powered by Queue-Times.com" linking to https://queue-times.com/; no CORS, so browsers go through our proxy)
 *   - Crowd calendar https://queue-times.com/parks/{id}/calendar/{yyyy}/{mm}  (daily crowd % back to 2014, and a
 *     forecast ~70 days ahead), read politely: a few pages per night, cached, with an identifying user agent.
 * Everything downloaded here stays in CACHE/qt (never committed). Only our own derived outputs are published. */
import fs from "node:fs";
import path from "node:path";
import { CACHE, QT_IDS, PARK_KEYS, httpGet, getJson, readJson, writeJson, sleep, log, warn, local, ageHours, exists } from "./util.mjs";

export const QT_DIR = path.join(CACHE, "qt");
export const CAL_FILE = path.join(QT_DIR, "calendar.json");             // {park: {date: {pct, f, icons, periods, events}}}
export const SNAP_FILE = path.join(QT_DIR, "forecast_snapshots.json");  // {issued: {park: {date: pct}}} QT's own forecasts as read each night
const RAW = path.join(QT_DIR, "cal");
const PAUSE_MS = 4000;   // between calendar pages

const unesc = s => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const CELL = /<a class="box is-fullheight calendar-day[^"]*"[^>]*href="\/parks\/\d+\/calendar\/(\d{4})\/(\d{2})\/(\d{2})">([\s\S]*?)<\/a>/g;
// One month page -> {date: {pct (0-100 or null), f (true = forecast), icons [], periods [[label|null, "HH:MM", "HH:MM"]]}}
export function parseCalendar(html) {
  const out = {};
  for (const m of html.matchAll(CELL)) {
    const [, y, mo, d, body] = m;
    const pct = body.match(/calendar-day-percent'>(\d+)</);
    const icons = [...body.matchAll(/aria-label='([^']+)' class='calendar-day-icon'/g)].map(x => x[1]);
    const periods = [...body.matchAll(/calendar-day-period'>([\s\S]*?)<\/div>/g)].map(x => {
      const lab = x[1].match(/aria-label="([^"]+)"/), t = x[1].match(/(\d\d:\d\d)-(\d\d:\d\d)/);
      return t ? [lab ? unesc(lab[1]) : null, t[1], t[2]] : null;
    }).filter(Boolean);
    out[`${y}-${mo}-${d}`] = { pct: pct ? +pct[1] : null, f: body.includes("calendar-day-forecast"), icons, periods };
  }
  return out;
}

// Fetch one month page (cached; months that ended before last month are never re-read). Returns parsed days or null.
export async function calendarMonth(park, month, { refreshHours = 20, offline = false } = {}) {
  const id = QT_IDS[park], file = path.join(RAW, `${id}_${month.replace("-", "_")}.html`);
  const nowYm = local().date.slice(0, 7);
  const fresh = exists(file) && (month < prevMonth(nowYm) || ageHours(file) < refreshHours);
  if (!fresh && !offline) {
    const r = await httpGet(`https://queue-times.com/parks/${id}/calendar/${month.slice(0, 4)}/${month.slice(5, 7)}`, { accept: "text/html", retries: 2 });
    if (r.ok && r.text.includes("calendar-day")) { fs.mkdirSync(RAW, { recursive: true }); fs.writeFileSync(file, r.text); }
    else warn(`Queue-Times calendar ${park} ${month}: ${r.error || "HTTP " + r.status}${exists(file) ? " (kept the cached copy)" : ""}`);
    await sleep(PAUSE_MS);
  }
  if (!exists(file)) return null;
  return parseCalendar(fs.readFileSync(file, "utf8"));
}
function prevMonth(ymS) { let [y, m] = ymS.split("-").map(Number); if (--m < 1) { m = 12; y--; } return `${y}-${String(m).padStart(2, "0")}`; }

// Merge freshly parsed months into calendar.json; also snapshot QT's forecasts (so they can be scored later).
export function mergeCalendar(parsedByPark, issued) {
  const cal = readJson(CAL_FILE, {}) || {}, snaps = readJson(SNAP_FILE, {}) || {};
  let changed = 0;
  for (const park of Object.keys(parsedByPark)) {
    cal[park] = cal[park] || {};
    for (const [d, v] of Object.entries(parsedByPark[park])) {
      const old = cal[park][d];
      // an actual never gets replaced by a forecast, and an empty cell never replaces a real one
      if (old && !old.f && old.pct != null && (v.f || v.pct == null)) continue;
      if (v.pct == null && old) continue;
      cal[park][d] = v; changed++;
      if (v.f && v.pct != null && issued && d >= issued) ((snaps[issued] = snaps[issued] || {})[park] = snaps[issued][park] || {})[d] = v.pct;
    }
  }
  // keep ~15 months of forecast snapshots (enough to score every horizon over a rolling year)
  const keys = Object.keys(snaps).sort(); while (keys.length > 460) delete snaps[keys.shift()];
  writeJson(CAL_FILE, cal); writeJson(SNAP_FILE, snaps);
  return changed;
}

// The nightly read: current month + next `ahead` months for every park, plus up to `backfill` older months that are
// still missing from the cache (walks back towards `backTo`, so a lost cache heals itself over a few nights).
export async function refreshCalendar({ ahead = 2, backfill = 0, backTo = "2022-01", offline = false } = {}) {
  const nowYm = local().date.slice(0, 7), months = [prevMonth(nowYm), nowYm];
  { let [y, m] = nowYm.split("-").map(Number); for (let i = 0; i < ahead; i++) { if (++m > 12) { m = 1; y++; } months.push(`${y}-${String(m).padStart(2, "0")}`); } }
  const parsed = {}; let pages = 0, failed = 0;
  for (const park of PARK_KEYS) {
    parsed[park] = {};
    for (const mo of months) {
      // last month only needs one re-read after it ends (its final days turn from forecast into actuals)
      const r = await calendarMonth(park, mo, { offline, refreshHours: mo < nowYm ? 24 * 6 : 20 });
      if (r) { Object.assign(parsed[park], r); pages++; } else failed++;
    }
  }
  // backfill: months still missing between backTo and two months ago. The months the forecast needs come first:
  // "same time last year" and two years ago (a month before today through ~70 days ahead), then the rest newest-first,
  // so a lost or brand-new cache gets the forecast its history on the first night and heals the rest over a few nights.
  let filled = 0;
  if (backfill > 0 && !offline) {
    const cal = readJson(CAL_FILE, {}) || {};
    const ymAdd = (mo, k) => { let [y, m] = mo.split("-").map(Number); m += k; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, "0")}`; };
    const limit = prevMonth(nowYm), order = [], seen = new Set();
    const push = mo => { if (mo >= backTo && mo < limit && !seen.has(mo)) { seen.add(mo); order.push(mo); } };
    for (const yrs of [1, 2]) for (let k = -1; k <= 3; k++) push(ymAdd(nowYm, k - 12 * yrs));
    for (let mo = ymAdd(limit, -1); mo >= backTo; mo = ymAdd(mo, -1)) push(mo);
    outer: for (const mo of order) {
      for (const park of PARK_KEYS) {
        const have = cal[park] && Object.keys(cal[park]).some(d => d.startsWith(mo) && cal[park][d].pct != null);
        const file = path.join(RAW, `${QT_IDS[park]}_${mo.replace("-", "_")}.html`);
        if (have) continue;
        const cached = exists(file);
        if (!cached && filled >= backfill) break outer;
        const r = await calendarMonth(park, mo, { offline });
        if (r) parsed[park] = Object.assign(parsed[park] || {}, r);
        if (!cached) filled++;
      }
    }
  }
  const changed = mergeCalendar(parsed, local().date);
  log(`Queue-Times calendar: ${pages} current pages, ${failed} failed, ${filled} backfill pages, ${changed} day cells updated`);
  return { pages, failed, filled };
}

// Live waits (Real Time API). Returns {lands:[{id,name,rides:[...]}], rides:[...]} or null.
export async function live(park) {
  const r = await getJson(`https://queue-times.com/parks/${QT_IDS[park]}/queue_times.json`, { retries: 2, timeoutMs: 20000 });
  return r.ok ? r.json : null;
}

// calendar.json -> {park: {date: {pct, f}}} restricted to real percentages
export function loadCalendar() { return readJson(CAL_FILE, {}) || {}; }
export function loadSnapshots() { return readJson(SNAP_FILE, {}) || {}; }

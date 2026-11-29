#!/usr/bin/env node
/* Bake per-ride hourly wait curves for the app: data/ride_curves.json.
 *
 * Node 20+, zero dependencies.  Usage:
 *   node tools/pipeline/bake_ride_curves.mjs [--days 7] [--out data/ride_curves.json] [--offline]
 *   TPW_API_KEY=... node tools/pipeline/bake_ride_curves.mjs --days 30      (a free key allows 30 days of history)
 *
 * Source: ThemeParks.wiki /v1/entity/{park}/history?date=YYYY-MM-DD (one call per park-day, one row per change) for the
 * last N completed park-local days, plus /v1/entity/{park}/schedule/{yyyy}/{mm} for each day's published hours.
 * Raw downloads are cached in .cache/tpw/ (gitignored) so a re-run costs no API calls; a past day never changes.
 *
 * ThemeParks.wiki terms allow "derived or aggregated analysis" but not publishing the data "as data", so the output holds
 * DERIVED values only: per-ride MEDIANS over at least 3 days per hour (a curve built from fewer days is dropped), a
 * park-level reference index, and error figures. No per-day values are written.
 *
 * History budget: 60 history calls per hour without a key (600 with a free key). The script stops before the
 * RateLimit-History-Remaining header runs out, honours Retry-After on 429 and never makes more than --max-calls (50).
 *
 * Output (minified JSON, the format MC.rides reads):
 * { "v":2, "asof":"YYYY-MM-DD" (last day used), "days":[dates used], "src":"...",
 *   "band":{"pre":[[upTo,p10,p90],...], "live":[...]},   ratio actual/predicted by predicted-wait bucket (research backtest)
 *   "p":{ "MK":{ "ref":{"c23":32.8,"*":26.4}, "r":{ "<first 8 chars of the ride id>":[e, {"c23":[h0,n,w0,w1,...],"*":[...]}] } } } }
 *   type key = "c" + the park's published regular closing hour ("*" = all days); h0 = first park-local hour;
 *   n = days behind the curve; w = median minutes (null = fewer than 3 days for that hour);
 *   e = the ride's leave-one-day-out median absolute error in % of the actual wait (null when unknown);
 *   ref = mean posted standby over all ride-hours in regular hours of the days behind each type (the day-factor base).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const DAYS = Math.max(1, Math.min(30, +arg("days", 7)));
const OUT = path.resolve(ROOT, arg("out", "data/ride_curves.json"));
const MAX_CALLS = +arg("max-calls", 50);
const OFFLINE = process.argv.includes("--offline");
const CACHE = path.join(ROOT, ".cache", "tpw");
const BASE = "https://api.themeparks.wiki/v1";
const KEY = process.env.TPW_API_KEY || "";
const MIN_DAYS = 3;
const TZ = "America/New_York";
const PARKS = {
  MK: "75ea578a-adc8-4116-a54d-dccb60765ef9", EP: "47f90d2c-e191-4239-a466-5892ef59a88b",
  HS: "288747d1-8b4f-4a64-867e-ea7c9b27bad8", AK: "1c84a229-8862-4648-9c71-378ddd2c7693"
};
// Confidence bands (ratio actual / predicted, p10 and p90, by predicted-wait bucket) measured by the ride-hourly
// research backtest on held-out days (Nov 2026). The nightly scorer should replace these with its own rolling figures.
const BAND = { pre: [[15, 0.5, 1.45], [30, 0.3, 1.14], [60, 0.48, 1.1], [999, 0.54, 1.1]],
               live: [[15, 0.55, 1.6], [30, 0.34, 1.33], [60, 0.74, 1.25], [999, 0.78, 1.2]] };

/* ---------- time helpers (park-local wall clock without libraries) ---------- */
const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function local(ms) {
  const p = {}; for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24, min: +p.minute };
}
function localMidnight(ds) {          // epoch ms of 00:00 park time on date ds
  const [y, m, d] = ds.split("-").map(Number);
  let t = Date.UTC(y, m - 1, d, 5);   // 00:00 EST
  const l = local(t);
  if (l.date === ds && l.hour === 1) t -= 3600e3;   // EDT: 00:00 is 04:00 UTC
  return t;
}
const addDays = (ds, n) => new Date(Date.parse(ds + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

/* ---------- fetching with a cache and the history budget ---------- */
let calls = 0, historyRemaining = null;
const log = (...a) => console.log(...a);
async function getJson(url, cacheFile, { history = false, cacheable = true } = {}) {
  if (cacheFile && fs.existsSync(cacheFile) && fs.statSync(cacheFile).size > 200) return JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  if (OFFLINE) return null;
  if (history) {
    if (calls >= MAX_CALLS) { log(`  skip ${url}: --max-calls ${MAX_CALLS} reached`); return null; }
    if (historyRemaining !== null && historyRemaining <= 2) { log(`  skip ${url}: history budget nearly used (${historyRemaining} left this hour)`); return null; }
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const headers = { "accept": "application/json", "user-agent": "MagicCompanion-pipeline/1 (derived curves)" };
    if (KEY) headers["x-api-key"] = KEY;
    const res = await fetch(url, { headers });
    if (history) {
      calls++;
      const rem = res.headers.get("ratelimit-history-remaining");
      if (rem !== null && /^\d+$/.test(rem)) historyRemaining = +rem;
    }
    if (res.status === 429) {
      const ra = +(res.headers.get("retry-after") || 0);
      if (ra > 120) { log(`  429 for ${url}: retry-after ${ra}s is too long, stopping history calls`); historyRemaining = 0; return null; }
      await new Promise(r => setTimeout(r, Math.max(5, ra) * 1000)); continue;
    }
    const text = await res.text();
    if (res.status === 403 && /HISTORY_WINDOW_EXCEEDED/.test(text)) { log(`  ${url}: outside the history window for this key`); return null; }
    if (!res.ok) { log(`  ${url}: HTTP ${res.status}`); return null; }
    const j = JSON.parse(text);
    if (cacheFile && cacheable) { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, text); }
    if (history) await new Promise(r => setTimeout(r, 700));   // gentle pacing
    return j;
  }
  return null;
}

/* ---------- schedule: regular hours, early entry ---------- */
async function schedule(code, months) {
  const days = {};
  for (const ym of months) {
    // past months never change; the current month is re-read when the cached copy is over a day old
    const file = path.join(CACHE, `schedule_${code}_${ym}.json`);
    if (fs.existsSync(file) && ym >= local(Date.now()).date.slice(0, 7) && Date.now() - fs.statSync(file).mtimeMs > 864e5) fs.unlinkSync(file);
    const j = await getJson(`${BASE}/entity/${PARKS[code]}/schedule/${ym.slice(0, 4)}/${ym.slice(5, 7)}`, file);
    for (const s of (j && j.schedule) || []) (days[s.date] = days[s.date] || []).push(s);
  }
  return days;
}
function dayInfo(entries) {
  const reg = (entries || []).filter(e => e.type === "OPERATING" && e.openingTime && e.closingTime);
  if (!reg.length) return null;
  const open = Math.min(...reg.map(e => Date.parse(e.openingTime))), close = Math.max(...reg.map(e => Date.parse(e.closingTime)));
  const ee = (entries || []).filter(e => e.type === "TICKETED_EVENT" && /early/i.test(e.description || "")).map(e => [Date.parse(e.openingTime), Date.parse(e.closingTime)]);
  return { open, close, ee, closeHour: local(close).hour };
}
const overlap = (a0, a1, b0, b1) => Math.max(0, (Math.min(a1, b1) - Math.max(a0, b0)) / 60e3);

/* ---------- one park-day of history -> time-weighted hourly means per ride ---------- */
function standby(row) {
  const w = row && row.queue && row.queue.STANDBY ? row.queue.STANDBY.waitTime : null;
  return typeof w === "number" && w >= 0 && w <= 600 ? w : null;
}
function hourly(j, ds, info) {
  const d0 = localMidnight(ds), d1 = localMidnight(addDays(ds, 1)), out = {};   // rideId -> {hour: wait}
  const regWaits = [];
  for (const ent of (j && j.entities) || []) {
    if (ent.entityType !== "ATTRACTION") continue;
    const op = ent.opening || {};
    const hist = (ent.history || []).slice().sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    if (!hist.some(r => standby(r) !== null) && standby(op) === null) continue;
    const steps = [[d0, op.status, standby(op)]];
    for (const r of hist) { const t = Date.parse(r.time); if (t >= d0 && t < d1) steps.push([t, r.status, standby(r)]); }
    for (let h0 = d0; h0 < d1; h0 += 3600e3) {
      const h1 = h0 + 3600e3;
      let wsum = 0, wmin = 0;
      for (let i = 0; i < steps.length; i++) {
        const [t, st, w] = steps[i], tn = i + 1 < steps.length ? steps[i + 1][0] : d1;
        const m = overlap(t, tn, h0, h1);
        if (m > 0 && st === "OPERATING" && w !== null) { wsum += w * m; wmin += m; }
      }
      if (wmin < 30) continue;                                  // an hour counts when >= 30 minutes had a posted wait
      const reg = overlap(h0, h1, info.open, info.close) >= 30, ee = info.ee.some(([a, b]) => overlap(h0, h1, a, b) >= 30);
      if (!reg && !ee) continue;                                // only regular hours and Early Entry
      const hr = local(h0 + 1800e3).hour, w = wsum / wmin;
      (out[ent.id] = out[ent.id] || {})[hr] = w;
      if (reg) regWaits.push(w);
    }
  }
  return { rides: out, parkIndex: mean(regWaits) };
}

/* ---------- main ---------- */
async function main() {
  const today = local(Date.now()).date;
  const dates = []; for (let i = DAYS; i >= 1; i--) dates.push(addDays(today, -i));
  const months = [...new Set(dates.map(d => d.slice(0, 7)))];
  log(`Ride curves from ${dates[0]} to ${dates.at(-1)} (${DAYS} completed days, park time; key ${KEY ? "set" : "not set"})`);
  const result = { v: 2, asof: null, days: [], src: "Derived from Magic Companion's own reading of the ThemeParks.wiki history feed: medians of at least " + MIN_DAYS + " days per hour, no per-day values", band: BAND, p: {} };
  const usedDays = new Set();
  for (const code of Object.keys(PARKS)) {
    const sched = await schedule(code, months);
    const perDay = [];   // {ds, type, rides, parkIndex}
    for (const ds of dates) {
      const info = dayInfo(sched[ds]);
      if (!info) { log(`  ${code} ${ds}: no published hours, skipped`); continue; }
      const j = await getJson(`${BASE}/entity/${PARKS[code]}/history?date=${ds}`, path.join(CACHE, `hist_${code}_${ds}.json`), { history: true });
      if (!j) continue;
      const h = hourly(j, ds, info);
      if (!Object.keys(h.rides).length) { log(`  ${code} ${ds}: no ride hours`); continue; }
      perDay.push({ ds, type: "c" + String(info.closeHour).padStart(2, "0"), ...h });
      usedDays.add(ds);
    }
    log(`  ${code}: ${perDay.length} usable days (${perDay.map(d => d.ds.slice(5) + ":" + d.type).join(" ")})`);
    const types = [...new Set(perDay.map(d => d.type))].filter(t => perDay.filter(d => d.type === t).length >= MIN_DAYS);
    const ref = {};
    for (const t of types.concat("*")) {
      const ds = perDay.filter(d => t === "*" || d.type === t).map(d => d.parkIndex).filter(x => x != null);
      if (ds.length >= MIN_DAYS) ref[t] = Math.round(mean(ds) * 10) / 10;
    }
    const rideIds = [...new Set(perDay.flatMap(d => Object.keys(d.rides)))].sort();
    const r = {};
    for (const id of rideIds) {
      const curves = {}, errsTyped = [], errsAll = [];
      for (const t of types.concat("*")) {
        const days = perDay.filter(d => (t === "*" || d.type === t) && d.rides[id]);
        if (days.length < MIN_DAYS) continue;
        const hours = [...new Set(days.flatMap(d => Object.keys(d.rides[id]).map(Number)))].sort((a, b) => a - b);
        const cell = {}, errs = t === "*" ? errsAll : errsTyped;
        for (const hr of hours) {
          const v = days.map(d => d.rides[id][hr]).filter(x => x != null);
          if (v.length < MIN_DAYS) continue;
          cell[hr] = Math.round(median(v));
          // leave-one-day-out error of the median (how far a day typically sits from the others)
          v.forEach((w, i) => { if (w >= 5) errs.push(Math.abs(median(v.filter((_, k) => k !== i)) - w) / w); });
        }
        const hs = Object.keys(cell).map(Number);
        if (!hs.length) continue;
        const h0 = Math.min(...hs), h1 = Math.max(...hs), arr = [h0, days.length];
        for (let hr = h0; hr <= h1; hr++) arr.push(cell[hr] != null ? cell[hr] : null);
        curves[t] = arr;
      }
      if (!curves["*"]) continue;
      const errs = errsTyped.length ? errsTyped : errsAll;
      r[id.slice(0, 8)] = [errs.length ? Math.round(median(errs) * 100) : null, curves];
    }
    const ids8 = Object.keys(r);
    if (new Set(ids8).size !== ids8.length) throw new Error("8-character ride id prefixes collide in " + code);
    if (Object.keys(r).length) result.p[code] = { ref, r };
  }
  result.days = [...usedDays].sort();
  result.asof = result.days.at(-1) || null;
  if (!result.days.length || !Object.keys(result.p).length) {
    log("No usable history: data/ride_curves.json left unchanged.");
    process.exitCode = 1; return;
  }
  const s = JSON.stringify(result);
  fs.writeFileSync(OUT + ".tmp", s + "\n"); fs.renameSync(OUT + ".tmp", OUT);
  const nR = Object.values(result.p).reduce((a, p) => a + Object.keys(p.r).length, 0);
  const nC = Object.values(result.p).reduce((a, p) => a + Object.values(p.r).reduce((b, x) => b + Object.keys(x[1]).length, 0), 0);
  log(`Wrote ${path.relative(ROOT, OUT)}: ${nR} rides, ${nC} curves, ${s.length} bytes; ${calls} history calls made` + (historyRemaining !== null ? `, ${historyRemaining} left this hour` : ""));
}
main().catch(e => { console.error(e); process.exit(1); });

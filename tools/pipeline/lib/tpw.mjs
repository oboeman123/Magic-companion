/* ThemeParks.wiki (api.themeparks.wiki/v1). Free tier: "commercial with attribution, no resale"; raw data must not be
 * republished as data, so everything fetched here stays in CACHE/tpw and only derived values leave this module's callers.
 * Budgets: 300 requests/min per IP; history endpoints 60/hour without a key (600 with TPW_API_KEY), 7 days of history
 * without a key (30 with a free key). */
import fs from "node:fs";
import path from "node:path";
import { CACHE, TPW_IDS, TPW_CODE, PARK_KEYS, getJson, readJson, writeJson, sleep, log, warn, local, exists, ageHours, monthsFrom, addDays } from "./util.mjs";

export const TPW_DIR = path.join(CACHE, "tpw");
export const SCHED_FILE = path.join(TPW_DIR, "sched_compact.json");   // {park: {date: {op:[iso,iso], ev:[[type,desc,HH:MM,HH:MM]], multi, prem, single:{}, soldOut:[]}}}
const BASE = "https://api.themeparks.wiki/v1";
const KEY = process.env.TPW_API_KEY || "";
export const hasKey = () => !!KEY;
const hdr = () => KEY ? { "x-api-key": KEY } : {};
export const historyBudget = { used: 0, remaining: null, max: KEY ? 120 : 40 };

export async function liveData(park) {
  const r = await getJson(`${BASE}/entity/${TPW_IDS[park]}/live`, { retries: 2, timeoutMs: 20000 });
  return r.ok ? r.json : null;
}

/* ---------- schedules ---------- */
function compactMonth(j) {
  const days = {};
  for (const x of (j && j.schedule) || []) {
    const d = days[x.date] = days[x.date] || { op: null, ev: [], multi: null, prem: null, single: {}, soldOut: [] };
    if (x.type === "OPERATING") {
      if (!d.op || Date.parse(x.openingTime) < Date.parse(d.op[0])) d.op = [x.openingTime, x.closingTime];
      for (const p of x.purchases || []) {
        const a = p.price && p.price.amount != null ? p.price.amount / 100 : null;
        if (/multi/i.test(p.name)) d.multi = a; else if (/premier/i.test(p.name)) d.prem = a;
        else d.single[String(p.name).replace("Lightning Lane for ", "")] = a;
        if (p.available === false) d.soldOut.push(String(p.name).replace("Lightning Lane for ", ""));
      }
    } else d.ev.push([x.type, x.description || null, String(x.openingTime || "").slice(11, 16), String(x.closingTime || "").slice(11, 16)]);
  }
  return days;
}
// Refresh schedule months (default: last month .. +3) into sched_compact.json. Past days keep what was published then,
// except that a day we already have is only overwritten by a non-empty record. Returns {changes: [...] (hours changed)}.
export async function refreshSchedules({ months = null, offline = false } = {}) {
  const sched = readJson(SCHED_FILE, {}) || {};
  const now = local().date, list = months || monthsFrom(addDays(now.slice(0, 8) + "01", -1), 5);
  const changes = []; let ok = 0, bad = 0;
  for (const park of PARK_KEYS) {
    sched[park] = sched[park] || {};
    for (const mo of list) {
      const file = path.join(TPW_DIR, `schedule_${TPW_CODE[park]}_${mo}.json`);
      let j = null;
      if (!offline && !(exists(file) && ageHours(file) < 6 && fs.statSync(file).size > 200)) {
        const r = await getJson(`${BASE}/entity/${TPW_IDS[park]}/schedule/${mo.slice(0, 4)}/${mo.slice(5, 7)}`, { headers: hdr() });
        if (r.ok) { fs.mkdirSync(TPW_DIR, { recursive: true }); fs.writeFileSync(file, r.text); j = r.json; ok++; }
        else { bad++; warn(`ThemeParks.wiki schedule ${park} ${mo}: ${r.error}`); }
        await sleep(250);
      }
      if (!j) j = readJson(file, null);
      if (!j) continue;
      for (const [d, rec] of Object.entries(compactMonth(j))) {
        if (!rec.op && sched[park][d] && sched[park][d].op) continue;
        const old = sched[park][d];
        if (old && old.op && rec.op && d >= now && (old.op[0] !== rec.op[0] || old.op[1] !== rec.op[1]))
          changes.push({ park, date: d, from: old.op.map(t => t.slice(11, 16)).join("-"), to: rec.op.map(t => t.slice(11, 16)).join("-") });
        // keep the last LL prices we saw for a day once Disney stops listing them (sold out / past)
        if (old && rec.multi == null && old.multi != null) rec.multi = old.multi;
        sched[park][d] = rec;
      }
    }
  }
  writeJson(SCHED_FILE, sched);
  log(`ThemeParks.wiki schedules: ${ok} months fetched, ${bad} failed, ${changes.length} future hour changes`);
  return { sched, changes, ok, bad };
}
export const loadSchedules = () => readJson(SCHED_FILE, {}) || {};

/* ---------- history (counts against the history budget) ---------- */
async function historyGet(url, cacheFile) {
  if (cacheFile && exists(cacheFile) && fs.statSync(cacheFile).size > 200) return readJson(cacheFile, null);
  if (historyBudget.used >= historyBudget.max || (historyBudget.remaining != null && historyBudget.remaining <= 3)) { warn(`history budget reached, skipped ${url.replace(BASE, "")}`); return null; }
  const r = await getJson(url, { headers: hdr(), timeoutMs: 60000 });
  historyBudget.used++;
  const rem = r.headers && r.headers.get && r.headers.get("ratelimit-history-remaining");
  if (rem != null && /^\d+$/.test(rem)) historyBudget.remaining = +rem;
  await sleep(800);
  if (!r.ok) { warn(`ThemeParks.wiki ${url.replace(BASE, "")}: ${r.error}`); return null; }
  if (cacheFile) { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, r.text); }
  return r.json;
}
// /history/daily for one park and one completed date (all entities). Cached forever (a past day never changes).
export function historyDaily(park, date) {
  return historyGet(`${BASE}/entity/${TPW_IDS[park]}/history/daily?from=${date}&to=${date}`, path.join(TPW_DIR, "daily", `${park}_${date}.json`));
}
// /history?date= (one row per change, ~1 MB). Same cache file names as bake_ride_curves.mjs, so a day is fetched once.
export function historyDay(park, date) {
  return historyGet(`${BASE}/entity/${TPW_IDS[park]}/history?date=${date}`, path.join(TPW_DIR, `hist_${TPW_CODE[park]}_${date}.json`));
}

// Day crowd value (the unit of MC.crowd): mean over attractions of inParkHours.standby.mean (rides with >= 60 min
// operating in park hours). Also the per-ride summary used for downtime notes. Derived values only.
// usualOf(rideId) -> the ride's usual all-day mean wait (minutes) or null. When given, a ride that was scheduled to run but
// was down nearly all day counts at that usual wait scaled by how busy the running rides were versus their usual: its
// line moved to the other rides, the park did not get quieter (Rise of the Resistance down 12.5 h at HS, Dec 24 2026).
export function dayValue(daily, date, usualOf) {
  const ents = (daily && (daily.entities || daily.children || daily.data)) || [];
  const rides = [];
  for (const e of ents) {
    if (e.entityType && e.entityType !== "ATTRACTION") continue;
    const day = (e.days || []).find(d => d.date === date);
    if (!day) continue;
    const ip = day.inParkHours || {};
    const m = ip.standby && ip.standby.mean;
    rides.push({ id: e.id, name: e.name, mean: typeof m === "number" ? m : null, op: ip.operatingMinutes ?? day.operatingMinutes ?? null,
      down: ip.downMinutes ?? day.downMinutes ?? null, sched: ip.scheduledMinutes ?? null, p90: ip.standby && ip.standby.p90 });
  }
  const timed = rides.filter(r => r.mean != null && r.mean > 0 && (r.op == null || r.op >= 60));
  let sum = timed.reduce((a, r) => a + r.mean, 0), n = timed.length;
  const filled = [];
  if (usualOf && n >= 5) {
    let so = 0, su = 0;
    for (const r of timed) { const u = usualOf(r.id); if (u != null && u >= 1) { so += r.mean; su += u; } }
    const ratio = su >= 20 ? Math.min(2.8, Math.max(0.35, so / su)) : null;
    if (ratio) for (const r of rides) {
      if (timed.includes(r) || !(r.sched >= 120) || !(r.down >= 0.75 * r.sched)) continue;   // refurbishments (not scheduled) stay out
      const u = usualOf(r.id); if (u == null || u < 5) continue;
      sum += u * ratio; n++; filled.push([r.name, Math.round(u * ratio)]);
    }
  }
  const value = timed.length >= 5 ? sum / n : null;
  return { value, n: timed.length, rides, filled };
}

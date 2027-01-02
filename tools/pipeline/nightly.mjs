#!/usr/bin/env node
/* Nightly learning run (GitHub Actions .github/workflows/nightly.yml, ~3:35 AM Eastern). Node 20+, zero dependencies.
 *
 *   node tools/pipeline/nightly.mjs [--date YYYY-MM-DD (the completed day to process; default yesterday, park time)]
 *        [--skip-curves] [--refit] [--no-refit] [--offline]
 *
 * Steps (each one is isolated: a failure is logged in the notes, keeps yesterday's good file and the run goes on):
 *   1. schedules      ThemeParks.wiki /schedule months (last .. +3) -> cache; future hour changes for the notes
 *   2. queue-times    Queue-Times crowd calendar: last/current/next 2 months (+ a few missing older months) -> cache;
 *                     its forecasts are snapshotted so they can be scored like ours
 *   3. actuals        ThemeParks.wiki /history/daily for the last 7 days -> data/archive/actuals.json (day crowd value,
 *                     observed level, long ride closures) + the ride registry (new / renamed / removed rides)
 *   4. intraday       the collector's 15-minute samples for yesterday -> data/archive/intraday/YYYY-MM.json (hourly park
 *                     curve, Queue-Times vs ThemeParks.wiki cross-check, feed health)
 *   5. score          every forecast we issued in advance (day of, day before, week before, 2 and 4 weeks before)
 *                     against ThemeParks.wiki actuals -> data/scorecard.json; ours vs Queue-Times' forecast against
 *                     Queue-Times actuals (aggregates only)
 *   6. recalibrate    per park x day-type bias (shrunk), the minutes scale, the Queue-Times blend weight; accuracy table
 *                     from the rolling scorecard once it has enough days; monthly refit (tools/pipeline/fit_crowd.mjs)
 *   7. curves         node tools/pipeline/bake_ride_curves.mjs --days 7 (30 with TPW_API_KEY)
 *   8. lands          Queue-Times lands -> data/lands.json (ride -> land, matched to ThemeParks.wiki ids)
 *   9. forecast       the next 70 days for every park -> data/forecast.json; archived in data/archive/issued.json
 *  10. notes          data/notes/YYYY-MM-DD.md (maintainer only; not linked from the app)
 * Exit code 0 unless the forecast could not be written at all (then 1, so the workflow shows red). */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, DATA, CACHE, PARK_KEYS, PARK_NAME, TPW_IDS, httpGet, local, today as todayFn, addDays, dayDiff, readJson, writeJson, writeText, log, warn, fail, runLog, mean, median, round, exists, getJson } from "./lib/util.mjs";
import { refreshCalendar, loadCalendar, loadSnapshots, live as qtLive } from "./lib/qt.mjs";
import { refreshSchedules, loadSchedules, historyDaily, dayValue, hasKey, historyBudget, liveData } from "./lib/tpw.mjs";
import { C, buildTruth, rankForecast, lastYearInput, inputsFor, priceMaps, loadWx } from "./lib/crowd_data.mjs";
import { explainMisses, errorPatterns } from "./lib/explain.mjs";
import { loadHotels } from "./lib/hotels.mjs";
import { createRequire } from "node:module";
// usual all-day mean wait per ride (data/ride_curves.json, all-days curve), for counting rides that were down all day
const RIDES = createRequire(import.meta.url)("../../src/js/06-ride-model.js");
function usualDaily(park) {
  const rc = readJson(path.join(DATA, "ride_curves.json"), null); if (!rc) return null;
  RIDES.setCurves(rc);
  return id => { const cv = RIDES.curveFor(id, park.toUpperCase(), "*"); if (!cv) return null; const w = cv.w.filter(x => x != null); return w.length >= 6 ? w.reduce((a, b) => a + b, 0) / w.length : null; };
}

const U = C.util; const clamp01 = v => Math.min(1, Math.max(0, v));
const argv = process.argv.slice(2), arg = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 ? argv[i + 1] : d; };
const OFFLINE = argv.includes("--offline");
const TODAY = arg("today", todayFn());
const YDAY = arg("date", addDays(TODAY, -1));
const HORIZON = 70, ISSUE_H = [0, 1, 7, 14, 30];
const F = {
  priors: path.join(DATA, "crowd_priors.json"), forecast: path.join(DATA, "forecast.json"), score: path.join(DATA, "scorecard.json"),
  actuals: path.join(DATA, "archive", "actuals.json"), issued: path.join(DATA, "archive", "issued.json"),
  registry: path.join(DATA, "archive", "rides_registry.json"), lands: path.join(DATA, "lands.json"), status: path.join(DATA, "pipeline_status.json"),
  intraday: m => path.join(DATA, "archive", "intraday", `${m}.json`), notes: d => path.join(DATA, "notes", `${d}.md`)
};
const steps = {}, notes = { trends: [], abnormal: [], ideas: [], scores: [], info: [] };
async function step(name, fn) {
  const t0 = Date.now();
  try { const r = await fn(); steps[name] = { ok: true, ms: Date.now() - t0, ...(r && r.summary ? { summary: r.summary } : {}) }; return r; }
  catch (e) { steps[name] = { ok: false, ms: Date.now() - t0, error: String(e && e.stack || e).split("\n").slice(0, 3).join(" | ") }; fail(`step ${name}: ${e && e.message || e}`); return null; }
}
const priors = readJson(F.priors);
if (!priors) { console.error("data/crowd_priors.json is missing or unreadable"); process.exit(1); }
C.setPriors(priors);
const events = readJson(path.join(DATA, "events.json"), []) || [];
const lvl = (park, v, observed) => C.levelFor(park, v, priors, observed ? { observed: true } : null).level;

/* ---------------- 1. schedules ---------------- */
let schedChanges = [];
async function stepSchedules() {
  const r = await refreshSchedules({ offline: OFFLINE });
  schedChanges = r.changes;
  if (r.bad && !r.ok) throw new Error("no schedule month could be read");
  return { summary: `${r.ok} months read, ${r.changes.length} future hour changes` };
}
/* ---------------- 2. Queue-Times ---------------- */
async function stepQueueTimes() {
  const r = await refreshCalendar({ ahead: 2, backfill: OFFLINE ? 0 : 40, backTo: "2023-01", offline: OFFLINE });
  if (!r.pages) throw new Error("no Queue-Times calendar page available");
  return { summary: `${r.pages} pages (${r.failed} failed, ${r.filled} older months filled)` };
}
/* ---------------- 3. actuals ---------------- */
async function stepActuals() {
  const actuals = readJson(F.actuals, {}) || {}, registry = readJson(F.registry, {}) || {};
  const from = addDays(YDAY, hasKey() ? -20 : -5), added = [];
  for (const park of PARK_KEYS) {
    const missing = []; for (let d = from; d <= YDAY; d = addDays(d, 1)) if (!(actuals[d] && actuals[d][park])) missing.push(d);
    if (!missing.length) continue;
    // one history call covers the whole range (ThemeParks.wiki pages by 31 days)
    const lo = missing[0], hi = missing.at(-1);
    let j = OFFLINE ? null : await historyDailyRange(park, lo, hi);
    if (!j) { warn(`actuals ${park} ${lo}..${hi}: no ThemeParks.wiki history`); continue; }
    for (const d of missing) {
      const dv = dayValue(j, d, usualDaily(park));
      if (dv.value == null) continue;
      const down = dv.rides.filter(r => r.down != null && r.down >= 90).sort((a, b) => b.down - a.down).slice(0, 4).map(r => [r.name, Math.round(r.down)]);
      (actuals[d] = actuals[d] || {})[park] = { v: round(dv.value, 1), n: dv.n, l: lvl(park, dv.value, true), down };
      added.push(`${park} ${d}`);
      for (const r of dv.rides) {
        const k = String(r.id).slice(0, 8), g = registry[park] = registry[park] || {};
        if (!g[k]) { g[k] = { name: r.name, first: d, last: d }; if (Object.keys(g).length > 5 && d === YDAY) notes.abnormal.push(`New ride id in ${PARK_NAME[park]}: ${r.name}`); }
        else {
          if (g[k].name !== r.name && d === YDAY) { notes.abnormal.push(`Renamed in ${PARK_NAME[park]}: "${g[k].name}" is now "${r.name}"`); g[k].name = r.name; }
          if (d > g[k].last && (r.op == null || r.op > 0)) g[k].last = d;
        }
      }
    }
  }
  for (const park of PARK_KEYS) for (const [k, r] of Object.entries(registry[park] || {}))
    if (dayDiff(YDAY, r.last) === 14) notes.abnormal.push(`${PARK_NAME[park]}: ${r.name} has not operated for 14 days (refurbishment or removed?)`);
  writeJson(F.actuals, actuals); writeJson(F.registry, registry);
  const y = actuals[YDAY] || {};
  for (const park of PARK_KEYS) {
    const a = y[park]; if (!a) { notes.abnormal.push(`No ThemeParks.wiki actuals for ${PARK_NAME[park]} on ${YDAY}`); continue; }
    a.down.filter(x => x[1] >= 120).forEach(x => notes.abnormal.push(`${PARK_NAME[park]}: ${x[0]} was down ${Math.round(x[1] / 6) / 10} h during park hours on ${YDAY}`));
  }
  return { summary: `${added.length} park-days added (${historyBudget.used} history calls)`, actuals };
}
async function historyDailyRange(park, from, to) {
  if (historyBudget.used >= historyBudget.max) { warn("history budget reached"); return null; }
  const url = d => `https://api.themeparks.wiki/v1/entity/${TPW_IDS[park]}/history/daily?from=${d}&to=${to}`;
  const headers = process.env.TPW_API_KEY ? { "x-api-key": process.env.TPW_API_KEY } : {};
  let r = await httpGet(url(from), { headers, timeoutMs: 60000 }); historyBudget.used++;
  // outside the window for this key: ask again from the earliest allowed date
  const m = !r.ok && r.status === 403 && /"earliestAllowedDate":"(\d{4}-\d\d-\d\d)"/.exec(r.text || "");
  if (m && m[1] <= to) { r = await httpGet(url(m[1]), { headers, timeoutMs: 60000 }); historyBudget.used++; }
  if (!r.ok) { warn(`ThemeParks.wiki history/daily ${park} ${from}..${to}: ${r.error || "HTTP " + r.status}`); return null; }
  let j; try { j = JSON.parse(r.text); } catch (e) { warn(`history/daily ${park}: bad JSON`); return null; }
  const f = path.join(CACHE, "tpw", "daily", `${park}_${to}.json`);
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, r.text);
  return j;
}
/* ---------------- 4. intraday (collector samples) ---------------- */
async function stepIntraday() {
  const file = path.join(CACHE, "collector", "samples", `${YDAY}.jsonl`);
  if (!exists(file)) { notes.abnormal.push(`Collector: no 15-minute samples for ${YDAY} (the collect workflow did not run or its cache was lost)`); return { summary: "no samples" }; }
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  const out = readJson(F.intraday(YDAY.slice(0, 7)), {}) || {}, day = out[YDAY] = {};
  for (const park of PARK_KEYS) {
    const L = lines.filter(x => x.p === park), byH = {}, ratio = [];
    let stale = 0, tpwN = 0, qtN = 0;
    const downRuns = {};
    for (const x of L) {
      const h = local(Date.parse(x.t)).hour;
      if (x.tpw) { tpwN++; if (x.tpw.m != null) (byH[h] = byH[h] || []).push(x.tpw.m); if (x.tpw.o > 3 && x.tpw.u && Date.parse(x.t) - Date.parse(x.tpw.u) > 60 * 60e3) stale++; for (const id of x.tpw.d || []) downRuns[id] = (downRuns[id] || 0) + 1; }
      if (x.qt) qtN++;
      if (x.tpw && x.qt && x.tpw.m && x.qt.m) ratio.push(x.qt.m / x.tpw.m);
    }
    const curve = {}; for (const [h, a] of Object.entries(byH)) curve[h] = round(mean(a), 1);
    day[park] = { samples: L.length, tpw: tpwN, qt: qtN, curve, qtRatio: round(median(ratio), 2), staleSamples: stale };
    if (L.length && L.length < 40) notes.abnormal.push(`Collector: only ${L.length} samples for ${PARK_NAME[park]} on ${YDAY} (expected ~70; GitHub may have skipped scheduled runs)`);
    if (stale >= 4) notes.abnormal.push(`Stale feed: ThemeParks.wiki showed no update for over an hour in ${stale} samples at ${PARK_NAME[park]}`);
    if (tpwN && qtN / tpwN < 0.5) notes.abnormal.push(`Queue-Times live answered only ${qtN} of ${tpwN} times for ${PARK_NAME[park]}`);
  }
  writeJson(F.intraday(YDAY.slice(0, 7)), out);
  return { summary: `${lines.length} samples` };
}
/* ---------------- 5. score ---------------- */
function spearmanOk(a, b) { return a.length >= 5 ? C.spearman(a, b) : null; }
function scoreRows(rows) {   // rows: [{park, date, pl, al, pv, av}]
  if (!rows.length) return { n: 0 };
  const sp = PARK_KEYS.map(p => { const r = rows.filter(x => x.park === p); return spearmanOk(r.map(x => x.pv), r.map(x => x.av)); }).filter(x => x != null && isFinite(x));
  return {
    n: rows.length, spearman: sp.length ? round(mean(sp), 3) : null,
    hit1: round(rows.filter(x => Math.abs(x.pl - x.al) <= 1).length / rows.length, 3),
    maeLevels: round(mean(rows.map(x => Math.abs(x.pl - x.al))), 2),
    maeMinutes: rows[0].av > 1 ? round(mean(rows.map(x => Math.abs(x.pv - x.av))), 1) : undefined,
    biasPct: rows[0].av > 1 ? round(100 * (Math.exp(mean(rows.map(x => Math.log(x.pv / x.av)))) - 1), 1) : undefined,
    misses: rows.slice().sort((a, b) => Math.abs(b.pl - b.al) - Math.abs(a.pl - a.al)).filter(x => Math.abs(x.pl - x.al) >= 3).slice(0, 5).map(x => `${x.date} ${x.park}: forecast ${x.pl}, actual ${x.al}`)
  };
}
let scorecard = null;
async function stepScore() {
  const actuals = readJson(F.actuals, {}) || {}, issued = readJson(F.issued, {}) || {};
  const card = { generated: new Date().toISOString(), through: YDAY, note: "Forecasts this pipeline issued in advance, scored against ThemeParks.wiki day values (our own truth: mean of the attractions' in-park-hours standby). Levels: observed day value ranked with priors.levels.obsCuts.", vsActuals: {}, vsQueueTimes: null };
  const rowsFor = (h, days) => {
    const rows = [];
    for (const [d, P] of Object.entries(issued)) {
      if (d > YDAY || dayDiff(YDAY, d) >= days) continue;
      for (const park of PARK_KEYS) { const e = P[park] && P[park][h], a = actuals[d] && actuals[d][park]; if (e && a) rows.push({ park, date: d, pl: e.l, al: a.l, pv: e.v, av: a.v, lv: e.lv, dt: e.dt, s: e.s }); }
    }
    return rows;
  };
  for (const h of [0, 1, 7, 14, 30]) { card.vsActuals[h] = {}; for (const w of [30, 90, 365]) card.vsActuals[h][w] = scoreRows(rowsFor(h, w)); }
  // ours vs Queue-Times' own forecast, both against Queue-Times actuals (re-ranked); published as aggregates only
  const cal = loadCalendar(), snaps = loadSnapshots(), truth = buildTruth(cal), cmp = {};
  for (const [issue, byPark] of Object.entries(snaps)) for (const park of PARK_KEYS) for (const [d, pct] of Object.entries((byPark && byPark[park]) || {})) {
    const t = truth[park][d]; if (!t || d > YDAY) continue;
    const h = dayDiff(d, issue), bucket = h <= 3 ? "1-3" : h <= 14 ? "4-14" : "15-70";
    const mine = issued[d] && issued[d][park] && Object.values(issued[d][park]).find(e => e.i === issue);
    const q = rankForecast(cal, park, pct, issue); if (!q) continue;
    const row = { park, date: d, qz: q.z, ql: q.lvl, tz: t.z, tl: t.lvl };
    if (mine) { row.mz = (mine.lo - Math.log(priors.levels[park].median)) / priors.parks[park].sigma; row.ml = mine.l; }
    (cmp[bucket] = cmp[bucket] || []).push(row);
  }
  card.vsQueueTimes = {};
  for (const [b, rows] of Object.entries(cmp)) {
    const both = rows.filter(r => r.ml != null);
    card.vsQueueTimes[b] = { n: rows.length, queueTimes: scoreRows(rows.map(r => ({ park: r.park, date: r.date, pl: r.ql, al: r.tl, pv: r.qz, av: r.tz }))).hit1 ?? null,
      matched: both.length, ours: both.length ? scoreRows(both.map(r => ({ park: r.park, date: r.date, pl: r.ml, al: r.tl, pv: r.mz, av: r.tz }))).hit1 : null,
      queueTimesMatched: both.length ? scoreRows(both.map(r => ({ park: r.park, date: r.date, pl: r.ql, al: r.tl, pv: r.qz, av: r.tz }))).hit1 : null };
  }
  card._blendRows = cmp;   // removed before writing
  scorecard = card;
  const y1 = card.vsActuals[1][30];
  if (y1.n) notes.scores.push(`Day-before forecasts, last 30 days: n=${y1.n}, within one level ${Math.round(y1.hit1 * 100)}%, MAE ${y1.maeLevels} levels / ${y1.maeMinutes} min, bias ${y1.biasPct}%${y1.spearman != null ? ", Spearman " + y1.spearman : ""}`);
  else notes.scores.push("No issued day-before forecast has an actual yet (the archive starts with the first nightly run), so there is nothing to score.");
  if (y1.n < 60) {   // early days: a clearly-labelled hindcast of the current model (not issued, not part of the scorecard)
    const sched = loadSchedules(), ctx = { cal, sched, events, share: readJson(path.join(DATA, "schools", "school_share.json"), null), ap: readJson(path.join(DATA, "ap_blockouts.json"), null), hotels: loadHotels(), wx: loadWx(), prices: priceMaps(sched) }, rows = [];
    for (const d of Object.keys(actuals).filter(d => dayDiff(YDAY, d) < 14)) for (const park of PARK_KEYS) {
      const a = actuals[d][park]; if (!a) continue;
      const f = C.dayForecast(park, d, inputsFor(park, d, ctx, 1, { lastYear: lastYearInput(park, d, truth, sched, cal, addDays(d, -1)) || undefined }), priors);
      rows.push({ park, date: d, pl: f.level, al: a.l, pv: f.value, av: a.v });
    }
    const h = scoreRows(rows);
    if (h.n) notes.scores.push(`Hindcast (NOT issued in advance, not in the scorecard): the current model on the last ${h.n} park-days with ThemeParks.wiki actuals: within one level ${Math.round(h.hit1 * 100)}%, MAE ${h.maeMinutes} min, bias ${h.biasPct}%` + (h.spearman != null ? `, within-park Spearman ${h.spearman}` : "") + ". Small sample: indicative only.");
  }
  for (const m of (card.vsActuals[1][30].misses || [])) notes.abnormal.push(`Crowd far off forecast: ${m}`);
  try {   // why the misses happened, and day types that are consistently off (see lib/explain.mjs)
    const sched = loadSchedules(), xctx = { cal, sched, events, share: readJson(path.join(DATA, "schools", "school_share.json"), null), ap: readJson(path.join(DATA, "ap_blockouts.json"), null), hotels: loadHotels(), wx: loadWx(), prices: priceMaps(sched) };
    notes.explain = explainMisses(rowsFor(1, 30), xctx, priors, p => PARK_NAME[p]);
    notes.patterns = errorPatterns(rowsFor(1, 90), xctx, priors, p => PARK_NAME[p]);
  } catch (e) { warn("explain: " + e.message); }
  // yesterday in detail
  for (const park of PARK_KEYS) {
    const a = actuals[YDAY] && actuals[YDAY][park], e1 = issued[YDAY] && issued[YDAY][park] && issued[YDAY][park][1], t = truth[park][YDAY];
    notes.info.push(`${PARK_NAME[park]} ${YDAY}: actual ${a ? a.v + " min (level " + a.l + ")" : "n/a"}; our day-before forecast ${e1 ? e1.v + " min (level " + e1.l + ")" : "not issued"}; Queue-Times ${t ? (Math.abs(t.lvl - (a ? a.l : t.lvl)) <= 1 ? "agrees within a level" : "ranks it level " + t.lvl) : "not published yet"}`);
    if (a && e1 && Math.abs(a.l - e1.l) >= 3) notes.abnormal.push(`${PARK_NAME[park]} yesterday: forecast level ${e1.l}, actual ${a.l}`);
  }
  return { summary: `day-before n(30d)=${y1.n}` };
}
/* ---------------- 6. recalibrate ---------------- */
async function stepRecalibrate() {
  const out = JSON.parse(JSON.stringify(priors)), actuals = readJson(F.actuals, {}) || {}, issued = readJson(F.issued, {}) || {};
  const source = out.fitted ? "fitted" : "prior", changes = [];
  // (a) bias per park x day type, from day-before forecasts of the current model over the last 120 days
  const scored = [];
  for (const [d, P] of Object.entries(issued)) if (d <= YDAY && dayDiff(YDAY, d) < 120) for (const park of PARK_KEYS) {
    const e = P[park] && P[park][1], a = actuals[d] && actuals[d][park];
    if (e && a && e.s === source && e.lv != null) scored.push({ park, date: d, dayType: e.dt, observed: a.v, predicted: Math.exp(e.lv) });
  }
  if (scored.length >= 8) { out.calibration = C.learnCalibration(scored, { shrink: 10, source }); changes.push(`bias calibration from ${scored.length} scored days`); }
  // (b) minutes scale: ThemeParks.wiki day value vs Queue-Times rank on the same day (shrunk towards the current values)
  const truth = buildTruth(loadCalendar()); out.scale = out.scale || {};
  for (const park of PARK_KEYS) {
    const pts = Object.keys(actuals).filter(d => actuals[d][park] && truth[park][d]).map(d => [truth[park][d].z, Math.log(actuals[d][park].v)]);
    if (pts.length < 5) continue;
    const k = 14, m0 = Math.log(out.levels[park].median), s0 = out.parks[park].sigma, n = pts.length;
    const zx = mean(pts.map(p => p[0])), yx = mean(pts.map(p => p[1]));
    let sxx = 0, sxy = 0; for (const [z, y] of pts) { sxx += (z - zx) ** 2; sxy += (z - zx) * (y - yx); }
    const sig = Math.max(0.12, Math.min(0.6, (sxy + k * s0) / (sxx + k)));
    const med = Math.exp((n * (yx - sig * zx) + k * m0) / (n + k));
    out.scale[park] = { median: round(med, 1), sigma: round(sig, 3), n, through: YDAY };
    changes.push(`${park} minutes scale ${round(med, 1)} min x exp(${round(sig, 2)} z) from ${n} days`);
    if (n >= 7) out.levels[park].obsCuts = C.lognormalCuts(med, sig), out.levels[park].obsSource = `ThemeParks.wiki day values vs Queue-Times rank, ${n} days (shrunk)`;
  }
  // (c) Queue-Times blend weight per horizon bucket (0 until at least 40 matched park-days say it helps)
  const blend = {}, rowsB = (scorecard && scorecard._blendRows) || {};
  for (const [b, rows] of Object.entries(rowsB)) {
    const R = rows.filter(r => r.mz != null); if (R.length < 40) { blend[b] = { w: 0, n: R.length }; continue; }
    let best = { w: 0, e: Infinity };
    for (let w = 0; w <= 1.0001; w += 0.1) { const e = mean(R.map(r => ((1 - w) * r.mz + w * r.qz - r.tz) ** 2)); if (e < best.e) best = { w, e }; }
    blend[b] = { w: round(best.w * R.length / (R.length + 60), 2), n: R.length };
  }
  out.qtBlend = { buckets: blend, rule: "weight on Queue-Times' own forecast (re-ranked) chosen by squared error on matched days, shrunk n/(n+60); 0 below 40 days" };
  // (c2) hour-of-day shape for the live correction: median of (that hour's average wait / the day's value) per clock hour, last 60 days
  //      of collector samples (data/archive/intraday) against our day values (data/archive/actuals). Tested Dec 2026: by 11 AM the
  //      live-corrected level landed within one level ~80% of the time vs ~50% for the old generic profile.
  try {
    const intr = {}; for (const m of [addDays(TODAY, -62).slice(0, 7), addDays(TODAY, -31).slice(0, 7), TODAY.slice(0, 7)]) Object.assign(intr, readJson(F.intraday(m), {}) || {});
    const act = readJson(F.actuals, {}) || {};
    for (const park of PARK_KEYS) {
      const byH = {};
      for (const [d, r] of Object.entries(intr)) { if (dayDiff(TODAY, d) > 60) continue; const c = r[park] && r[park].curve, a = act[d] && act[d][park]; if (!c || !a || !(a.v > 0) || Object.keys(c).length < 6) continue; for (const [h, w] of Object.entries(c)) if (+h >= 7 && w > 0) (byH[h] = byH[h] || []).push(w / a.v); }
      const shape = {}; let days = 0;
      for (const [h, a] of Object.entries(byH)) if (a.length >= 6) { shape[h] = round(median(a), 3); days = Math.max(days, a.length); }
      if (Object.keys(shape).length >= 6) { out.parks[park].hourShape = shape; out.parks[park].hourShapeDays = days; }
    }
    changes.push("hour shapes for the live correction: " + PARK_KEYS.map(p => p + " " + (out.parks[p].hourShapeDays || 0) + "d").join(", "));
  } catch (e) { warn("hour shape: " + e.message); }
  // (d) accuracy from the rolling scorecard once it has enough park-days (otherwise the backtest stays)
  if (scorecard) {
    const live = [[1, 3], [7, 14], [30, 75]].map(([h, maxH]) => { const r = scorecard.vsActuals[h][365]; return r && r.n >= 120 ? { maxH, hit1: r.hit1, band: null, spearman: r.spearman, sdz: (out.accuracy[source] || [])[0] ? out.accuracy[source][0].sdz : 0.8, n: r.n, basis: `scored nightly: ${r.n} park-days issued ${h} day(s) ahead, last 365 days, vs ThemeParks.wiki actuals` } : null; });
    if (live.every(Boolean)) { out.accuracy[source] = live.map((r, i) => Object.assign({}, out.accuracy[source] && out.accuracy[source][i], r, { band: out.accuracy[source] && out.accuracy[source][i] ? out.accuracy[source][i].band : null })); changes.push("accuracy table now from the rolling scorecard"); }
    else out.accuracy.live = scorecard.vsActuals[1][365].n ? { note: `rolling scorecard has ${scorecard.vsActuals[1][365].n} day-before park-days; the app keeps the backtest figures until 120` } : undefined;
  }
  writeJson(F.priors, out); Object.assign(priors, out); C.setPriors(priors);
  // (e) monthly refit (1st of the month, or --refit): the backtest decides whether the fitted model ships
  const due = argv.includes("--refit") || (!argv.includes("--no-refit") && (TODAY.endsWith("-01") || !priors.fittedOn || dayDiff(TODAY, priors.fittedOn.through) > 35));
  if (due) {
    for (const park of PARK_KEYS) { const s = priors.scale && priors.scale[park]; if (s && s.n >= 28) { priors.levels[park].median = s.median; priors.parks[park].sigma = s.sigma; } }
    writeJson(F.priors, priors);
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools/pipeline/fit_crowd.mjs"), "--write", "--from", addDays(TODAY, -480)], { cwd: ROOT, encoding: "utf8", env: process.env, timeout: 15 * 60e3 });
    const tail = (r.stdout || "").trim().split("\n").filter(l => /Best fitted|Wrote|nothing/.test(l)).join(" ");
    if (r.status !== 0) throw new Error("fit_crowd failed: " + (r.stderr || "").slice(-300));
    changes.push("monthly refit: " + tail);
    Object.assign(priors, readJson(F.priors)); C.setPriors(priors);
  }
  if (changes.length) notes.info.push("Recalibration: " + changes.join("; "));
  return { summary: changes.join("; ") || "no change" };
}
/* ---------------- 7. ride curves ---------------- */
async function stepCurves() {
  if (argv.includes("--skip-curves")) return { summary: "skipped" };
  const days = hasKey() ? 30 : 7;
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/pipeline/bake_ride_curves.mjs"), "--days", String(days), "--max-calls", hasKey() ? "130" : "40"], { cwd: ROOT, encoding: "utf8", env: process.env, timeout: 25 * 60e3 });
  const out = (r.stdout || "") + (r.stderr || "");
  if (r.status !== 0) throw new Error("bake_ride_curves exited " + r.status + ": " + out.trim().split("\n").slice(-3).join(" | "));
  const rc = readJson(path.join(DATA, "ride_curves.json"));
  return { summary: `${rc ? rc.days.length : 0} days (${rc && rc.days.length ? rc.days[0] + ".." + rc.asof : "-"}), key ${hasKey() ? "set" : "not set"}` };
}
/* ---------------- 8. lands ---------------- */
const norm = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, "and").replace(/\b(the|a|an|disney'?s?|presented by .*)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export function matchLands(qt, tpw) {
  const ents = ((tpw && tpw.liveData) || []).filter(e => e.entityType === "ATTRACTION" || e.entityType === "SHOW");
  const byNorm = new Map(); for (const e of ents) byNorm.set(norm(e.name), e);
  const lands = [], rides = {}, q = {}; let matched = 0, total = 0;
  for (const land of (qt && qt.lands) || []) {
    lands.push(land.name);
    for (const r of land.rides || []) {
      total++;
      const n = norm(r.name);
      let e = byNorm.get(n);
      if (!e) { // prefix / containment match ("Seven Dwarfs Mine Train" vs "Seven Dwarfs Mine Train Coaster")
        const c = ents.filter(x => { const m = norm(x.name); return m.length > 4 && n.length > 4 && (m.startsWith(n) || n.startsWith(m) || m.includes(n) || n.includes(m)); });
        if (c.length === 1) e = c[0];
      }
      if (e && rides[e.id] == null) { rides[e.id] = lands.length - 1; matched++; }
      if (e && e.entityType === "ATTRACTION") q[r.id] = e.id;
    }
  }
  return { lands, rides, q, matched, total };
}
async function stepLands() {
  if (OFFLINE) return { summary: "offline" };
  const out = { generated: TODAY, src: "Land names and ride groupings from Queue-Times.com (Powered by Queue-Times.com, https://queue-times.com/), matched by name to ThemeParks.wiki ids", parks: {} };
  const old = readJson(F.lands, null);
  let unmatched = 0;
  for (const park of PARK_KEYS) {
    const [q, t] = await Promise.all([qtLive(park), liveData(park)]);
    if (!q || !t) { if (old && old.parks && old.parks[park]) out.parks[park] = old.parks[park]; warn(`lands ${park}: live feed missing, kept the previous mapping`); continue; }
    const m = matchLands(q, t);
    // keep ids that matched before but not today (closed rides drop out of a feed for a while)
    const prev = old && old.parks && old.parks[park];
    if (prev) for (const [id, li] of Object.entries(prev.rides)) if (m.rides[id] == null) { const name = prev.lands[li]; let ix = m.lands.indexOf(name); if (ix < 0) { m.lands.push(name); ix = m.lands.length - 1; } m.rides[id] = ix; }
    if (prev && prev.q) for (const [qid, id] of Object.entries(prev.q)) if (m.q[qid] == null) m.q[qid] = id;
    out.parks[park] = { lands: m.lands, rides: m.rides, q: m.q };
    unmatched += m.total - m.matched;
  }
  writeJson(F.lands, out);
  return { summary: `${Object.values(out.parks).reduce((a, p) => a + Object.keys(p.rides).length, 0)} rides mapped to lands (${unmatched} Queue-Times entries without a ThemeParks.wiki match)` };
}
/* ---------------- 9. forecast ---------------- */
async function stepForecast() {
  const cal = loadCalendar(), sched = loadSchedules(), truth = buildTruth(cal);
  const ctx = { cal, sched, events, share: readJson(path.join(DATA, "schools", "school_share.json"), null), ap: readJson(path.join(DATA, "ap_blockouts.json"), null), hotels: loadHotels(), wx: loadWx(), prices: priceMaps(sched) };
  const issued = readJson(F.issued, {}) || {};
  const blend = (priors.qtBlend && priors.qtBlend.buckets) || {};
  const wFor = h => { const b = h <= 3 ? "1-3" : h <= 14 ? "4-14" : "15-70"; return (blend[b] && blend[b].w) || 0; };
  const days = {}; let n = 0, withLy = 0, withQt = 0;
  for (let h = 0; h < HORIZON; h++) {
    const d = addDays(TODAY, h); days[d] = {};
    for (const park of PARK_KEYS) {
      const ly = lastYearInput(park, d, truth, sched, cal, TODAY);
      const extra = { today: TODAY, lastYear: ly || undefined };
      const c = cal[park] && cal[park][d];
      if (c && c.f && c.pct != null) { const q = rankForecast(cal, park, c.pct, TODAY); if (q) { extra.qtForecast = { z: q.z, w: wFor(h) }; withQt++; } }
      const inp = inputsFor(park, d, ctx, h, extra), fc = C.dayForecast(park, d, inp, priors);
      const wv = inp.weather ? { rain: clamp01((inp.weather.rain - 0.3) / 0.5), thunder: clamp01((inp.weather.thunder - 0.2) / 0.5), heat: clamp01((inp.weather.feelsMax - 95) / 10) } : null;
      if (ly) withLy++;
      const acc = fc.model.accKey;
      days[d][park] = { ...(wv && (wv.rain || wv.thunder || wv.heat) ? { wx: { rain: round(wv.rain, 3), thunder: round(wv.thunder, 3), heat: round(wv.heat, 3) } } : {}), lv: round(fc.model.logValue, 4), lo: round(fc.model.ownLogValue, 4), q: fc.model.qtWeight || 0, l: fc.level, v: fc.value, src: fc.model.source, acc, r: fc.reasons.map(r => [r.key, r.text, r.effectPct]) };
      n++;
      if (ISSUE_H.includes(h)) {
        ((issued[d] = issued[d] || {})[park] = issued[d][park] || {})[h] = { v: fc.value, l: fc.level, lv: round(fc.model.logValue, 4), lo: round(fc.model.ownLogValue, 4), dt: fc.dayType, s: fc.model.source, i: TODAY };
      }
    }
  }
  const keys = Object.keys(issued).sort(); while (keys.length && dayDiff(TODAY, keys[0]) > 400) delete issued[keys.shift()];
  const fcFile = { v: 1, generated: new Date().toISOString(), issued: TODAY, model: priors.fitted ? "fitted" : "prior", variant: priors.fittedVariant || null, horizon: HORIZON, note: "Nightly crowd forecast (log value lv includes the weather it was issued with, wx; the app swaps in newer weather and adds calibration). Derived values only.", days };
  if (n < PARK_KEYS.length * 30) throw new Error("forecast too short");
  // a bad night (history cache lost and the sources unreachable) must not replace a good recent forecast with a weaker one
  const prev = readJson(F.forecast, null);
  if (!withLy && prev && prev.withHistory && dayDiff(TODAY, prev.issued) <= 3) {
    warn(`forecast built without last-year history tonight; kept the forecast issued ${prev.issued}`);
    notes.abnormal.push("Forecast NOT replaced: no Queue-Times history available tonight (cache lost?); the previous forecast stays published.");
    return { summary: "kept previous forecast (no history tonight)" };
  }
  fcFile.withHistory = withLy > 0;
  writeJson(F.forecast, fcFile); writeJson(F.issued, issued);
  // trends for the notes: next 7 days by park
  for (const park of PARK_KEYS) notes.trends.push(`${PARK_NAME[park]} next 7 days: ` + Array.from({ length: 7 }, (_, i) => { const d = addDays(TODAY, i); return `${C.util.fmtHour ? "" : ""}${d.slice(5)} L${days[d][park].l}`; }).join(", "));
  return { summary: `${n} park-days (${withLy} with last-year history, ${withQt} with a Queue-Times forecast)` };
}
/* ---------------- 10. notes ---------------- */
// Archive, each night, how many headliner Lightning Lanes are ALREADY sold out for the coming days (derived counts only), keyed by
// lead time, so "sold out ahead of time" can be tested as a crowd indicator without hindsight (the schedule cache keeps only the
// latest status of a day). data/archive/ll_soldout.json: {date: {park: {lead: [singles sold out, multi pass sold out 0/1]}}}
let _llArchived = false;
function archiveSellouts(sched) {
  if (_llArchived) return; _llArchived = true;
  const file = path.join(DATA, "archive", "ll_soldout.json"), A = readJson(file, {}) || {};
  for (const lead of [0, 1, 2, 3, 7, 14]) {
    const d = addDays(TODAY, lead);
    for (const park of PARK_KEYS) {
      const r = sched[park] && sched[park][d]; if (!r || (r.multi == null && !Object.keys(r.single || {}).length)) continue;
      const so = r.soldOut || [], v = [so.filter(x => !/multi|premier/i.test(x)).length, so.some(x => /multi/i.test(x)) ? 1 : 0];
      ((A[d] = A[d] || {})[park] = A[d][park] || {})[lead] = v;
    }
  }
  for (const d of Object.keys(A)) if (dayDiff(TODAY, d) > 400) delete A[d];
  writeJson(file, A);
}
function lateSellouts() {
  const sched = loadSchedules(), out = [];
  try { archiveSellouts(sched); } catch (e) { warn("ll_soldout archive: " + e.message); }
  for (const park of PARK_KEYS) for (const d of [TODAY, addDays(TODAY, 1)]) { const r = sched[park] && sched[park][d]; if (r && r.soldOut && r.soldOut.length) out.push(`${PARK_NAME[park]} ${d}: ${r.soldOut.join(", ")} not available`); }
  return out;
}
function ideas() {
  const list = [];
  const sc = scorecard && scorecard.vsActuals;
  if (!hasKey()) list.push("Add a free ThemeParks.wiki key (secret TPW_API_KEY) so ride curves use 30 days instead of 7.");
  if (sc && sc[1][90].n >= 40 && Math.abs(sc[1][90].biasPct || 0) > 12) list.push(`Day-before forecasts are biased by ${sc[1][90].biasPct}% over 90 days: check the minutes scale (priors.scale) and the calibration cells.`);
  const qb = priors.qtBlend && priors.qtBlend.buckets;
  if (qb) for (const [b, x] of Object.entries(qb)) if (x.w >= 0.4) list.push(`Queue-Times' forecast carries weight ${x.w} at ${b} days: consider a richer stacking model for that range.`);
  const vq = scorecard && scorecard.vsQueueTimes;
  if (vq && vq["1-3"] && vq["1-3"].matched >= 30 && vq["1-3"].ours != null && vq["1-3"].queueTimesMatched != null && vq["1-3"].queueTimesMatched > vq["1-3"].ours + 0.05) list.push("Queue-Times beats our day-before forecast by more than 5 points within one level: look at weather inputs (they use the forecast weather).");
  list.push("Once 60+ days of collector samples exist, compare the 'now vs typical hour' signal with the day-before forecast for the Today screen.");
  list.push("Weather is in the baked forecast (Open-Meteo, data/weather.json: the day's own forecast up to 7 days out, typical weather beyond); the app swaps in its newer forecast.");
  return list;
}
function writeNotes() {
  const okSteps = Object.entries(steps).map(([k, s]) => `| ${k} | ${s.ok ? "ok" : "FAILED"} | ${(s.ms / 1000).toFixed(1)} s | ${s.ok ? (s.summary || "") : s.error.replace(/\|/g, "/").slice(0, 200)} |`);
  const md = [
    `# Pipeline notes ${TODAY} (processing ${YDAY})`, "",
    "Maintainer-only notes written by tools/pipeline/nightly.mjs. Not linked from the app.", "",
    "## Run", "", "| step | status | time | detail |", "|---|---|---|---|", ...okSteps, "",
    `History calls: ${historyBudget.used} (ThemeParks.wiki key ${hasKey() ? "set" : "not set"}).`, "",
    "## Yesterday", "", ...notes.info.map(s => "- " + s), "",
    "## Scores", "", ...notes.scores.map(s => "- " + s), "",
    "## Trends", "", ...(notes.trends.length ? notes.trends.map(s => "- " + s) : ["- (none)"]), "",
    "## Why the biggest misses happened", "", ...((notes.explain && notes.explain.length) ? notes.explain.map(s => "- " + s) : ["- No day-before miss of 3+ levels in the last 30 days."]), "",
    "## Day types that are consistently off (last 90 days, 4+ park-days, 1+ level)", "", ...((notes.patterns && notes.patterns.length) ? notes.patterns.map(s => "- " + s) : ["- None yet (needs more scored days)."]), "",
    "## Abnormalities", "",
    ...(notes.abnormal.length ? notes.abnormal.map(s => "- " + s) : ["- Nothing unusual detected."]),
    ...(schedChanges.length ? ["", "Schedule changes (future days):", ...schedChanges.slice(0, 20).map(c => `- ${PARK_NAME[c.park]} ${c.date}: ${c.from} -> ${c.to}`)] : []),
    ...(lateSellouts().length ? ["", "Lightning Lane sell-outs (today / tomorrow):", ...lateSellouts().map(s => "- " + s)] : []),
    ...(runLog.warnings.length ? ["", "Warnings:", ...runLog.warnings.slice(0, 30).map(s => "- " + s)] : []),
    ...(runLog.errors.length ? ["", "Errors:", ...runLog.errors.slice(0, 30).map(s => "- " + s)] : []),
    "", "## Ideas to improve the model", "", ...ideas().map(s => "- " + s), ""
  ].join("\n");
  writeText(F.notes(TODAY), md);
  // keep about a year of notes
  const dir = path.dirname(F.notes(TODAY));
  for (const f of fs.readdirSync(dir)) if (/^\d{4}-\d\d-\d\d\.md$/.test(f) && dayDiff(TODAY, f.slice(0, 10)) > 400) fs.unlinkSync(path.join(dir, f));
}

async function main() {
  const t0 = Date.now();
  log(`Nightly run ${TODAY}: processing ${YDAY}${OFFLINE ? " (offline)" : ""}`);
  await step("schedules", stepSchedules);
  await step("queue-times", stepQueueTimes);
  await step("actuals", stepActuals);
  await step("intraday", stepIntraday);
  await step("score", stepScore);
  await step("recalibrate", stepRecalibrate);
  await step("curves", stepCurves);
  await step("lands", stepLands);
  await step("forecast", stepForecast);
  if (scorecard) { const s = Object.assign({}, scorecard); delete s._blendRows; writeJson(F.score, s, { pretty: false }); }
  writeJson(F.status, { run: new Date().toISOString(), today: TODAY, processed: YDAY, seconds: Math.round((Date.now() - t0) / 1000), steps: Object.fromEntries(Object.entries(steps).map(([k, s]) => [k, { ok: s.ok, summary: s.summary || s.error || "" }])) });
  writeNotes();
  log(`Done in ${((Date.now() - t0) / 1000).toFixed(0)} s: ` + Object.entries(steps).map(([k, s]) => `${k} ${s.ok ? "ok" : "FAILED"}`).join(", "));
  if (!steps.forecast || !steps.forecast.ok) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });

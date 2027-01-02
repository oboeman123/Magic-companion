#!/usr/bin/env node
/* Fit MC.crowd on Queue-Times crowd-calendar history (mapped to our scale, see lib/crowd_data.mjs) and decide, by a
 * rolling-origin backtest, whether the fitted model replaces the shipped prior-only model.
 *
 *   node tools/pipeline/fit_crowd.mjs [--write] [--from 2025-08-01] [--to YYYY-MM-DD] [--report data/crowd_backtest.json]
 *
 * Backtest: for every target day d in [from, to] and horizon h in {1, 7, 30}, the forecast is made with a model refit
 * every 14 days on rows strictly before the origin d-h (truth for day t becomes known on t+1), with the inputs knowable
 * at that horizon (schedule, events, LL prices only when h <= 22, history features from before the origin). Level cut
 * points for a fitted model are the deciles of its own forecasts over the 365 days before the refit (past only).
 * Truth = Queue-Times actual re-ranked against the trailing 365 days (level = decile, band = tercile).
 * Metrics: within-park Spearman (mean of the 4 parks), within-1-level hit rate, band hit rate, level MAE, bias,
 * two-band misses. Queue-Times' own forecast cannot be backtested yet (past forecasts are not published); the nightly
 * pipeline archives it from now on and scores it next to ours (data/scorecard.json).
 *
 * --write: if the best fitted variant beats the prior on BOTH Spearman and the within-1 hit rate at h=7 over the
 * evaluation period, data/crowd_priors.json gets priors.fitted, the fitted cut points and the measured accuracy table.
 * Otherwise only the prior's measured accuracy is refreshed. Per-day values are never written. */
import fs from "node:fs";
import path from "node:path";
import { DATA, PARK_KEYS, readJson, writeJson, log, warn, today, addDays, round } from "./lib/util.mjs";
import { loadCalendar } from "./lib/qt.mjs";
import { loadSchedules } from "./lib/tpw.mjs";
import { C, buildTruth, lastYearInput, inputsFor, priceMaps, loadTsa, loadWx, loadIntl } from "./lib/crowd_data.mjs";
import { loadHotels } from "./lib/hotels.mjs";

const U = C.util;
const argv = process.argv.slice(2), arg = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 ? argv[i + 1] : d; };
const HS = [1, 7, 30];
const REFIT_EVERY = 14;

export function runBacktest({ priors, cal, sched, events, share, ap, hotels, tsa, wx, intl, from, to, variants }) {
  const truth = buildTruth(cal), ctx = { cal, sched, events, share, ap, hotels, tsa, wx, intl, prices: priceMaps(sched) }, priorsRef = priors;
  const allDates = [...new Set(PARK_KEYS.flatMap(p => Object.keys(truth[p])))].sort();
  to = to || allDates.at(-1);
  const targets = allDates.filter(d => d >= from && d <= to);
  const pm = (park, z) => priors.levels[park].median * Math.exp(priors.parks[park].sigma * z);
  // training rows (h = 0 inputs minus weather; history features as known the night before the day)
  const recCache = {};
  const rec = (park, d, ly) => {
    const k = park + d + ly;
    if (!recCache[k]) { const t = truth[park][d]; const e = ly ? { lastYear: lastYearInput(park, d, truth, sched, cal, d) || undefined } : {}; recCache[k] = { park, date: d, value: pm(park, t.z), inputs: inputsFor(park, d, ctx, 0, e) }; }
    return recCache[k];
  };
  const firstTruth = allDates[0];
  const refits = []; for (let n = U.dnum(from) - 31; n <= U.dnum(to); n += REFIT_EVERY) refits.push(n);
  const models = {};
  for (const V of variants.filter(v => v.fit)) {
    models[V.name] = {};
    for (const rn of refits) {
      const rows = [];
      for (const park of PARK_KEYS) for (let n = Math.max(rn - V.window, U.dnum(firstTruth)); n < rn; n++) { const d = U.dstr(n); if (truth[park][d]) rows.push(rec(park, d, V.ly)); }
      const fitted = C.fit(rows, priors, { lambda: V.lambda || 12, halfLifeDays: V.halfLife || 365, minRows: 60, minLyRows: 60, exclude: V.exclude || [] });
      const pr = Object.assign({}, priors, { fitted, calibration: {} });
      // cut points: deciles of this model's own forecasts over the 365 days before the refit
      const levels = {};
      for (const park of PARK_KEYS) {
        const vals = [];
        for (let n = rn - 365; n < rn; n++) { const d = U.dstr(n); if (!truth[park][d]) continue; vals.push(C.dayForecast(park, d, inputsFor(park, d, ctx, 7, V.ly ? { lastYear: lastYearInput(park, d, truth, sched, cal, U.dstr(n - 7)) || undefined } : {}), pr).value); }
        levels[park] = Object.assign({}, priors.levels[park], vals.length >= 120 ? { cuts: C.levelCuts(vals) } : {});
      }
      pr.levels = levels;
      models[V.name][rn] = pr;
    }
  }
  const modelAt = (name, originN) => { let b = null; for (const rn of refits) if (rn <= originN) b = rn; return b == null ? null : models[name][b]; };
  // predictions
  const preds = {};
  const put = (m, h, park, d, v) => { (((preds[m] = preds[m] || {})[h] = preds[m][h] || {})[park] = preds[m][h][park] || {})[d] = v; };
  for (const V of variants) for (const h of HS) for (const park of PARK_KEYS) for (const d of targets) {
    if (!truth[park][d]) continue;
    const origin = U.dstr(U.dnum(d) - h);
    if (V.baseline === "lyw") { const l = lastYearInput(park, d, truth, sched, cal, origin); if (l && (l.zw != null || l.z != null)) put(V.name, h, park, d, { level: Math.min(10, Math.max(1, Math.ceil(U.normCdf(l.zw != null ? l.zw : l.z) * 10))), value: l.zw != null ? l.zw : l.z }); continue; }
    const pr = V.fit ? modelAt(V.name, U.dnum(origin)) : priors; if (!pr) continue;
    const useLy = V.ly && !V.evalNoLy;
    const f = C.dayForecast(park, d, inputsFor(park, d, ctx, h, useLy ? { lastYear: lastYearInput(park, d, truth, sched, cal, origin) || undefined } : {}), pr);
    put(V.name, h, park, d, { level: f.level, value: f.value, pct: f.pct });
  }
  // metrics
  const metrics = (m, h, P0, P1) => {
    const all = { n: 0, hit1: 0, exact: 0, band: 0, big: 0, mae: 0, bias: 0, sp: [] }, per = {};
    for (const park of PARK_KEYS) {
      const pv = preds[m] && preds[m][h] && preds[m][h][park]; if (!pv) continue;
      const ds = Object.keys(pv).filter(d => d >= P0 && d <= P1); if (ds.length < 30) continue;
      const sp = C.spearman(ds.map(d => pv[d].value), ds.map(d => truth[park][d].r));
      let hit1 = 0, band = 0, big = 0, mae = 0, bias = 0, exact = 0;
      if (pv[ds[0]].value > 0 && m !== "lyWindowOnly") for (const d of ds) all.res = (all.res || []).concat([truth[park][d].z - Math.log(pv[d].value / priorsRef.levels[park].median) / priorsRef.parks[park].sigma]);
      const bandOf = l => l <= 3 ? 0 : l <= 7 ? 1 : 2;   // the app's low / medium / high (levels 1-3, 4-7, 8-10)
      for (const d of ds) { const t = truth[park][d].lvl, p = pv[d].level; if (Math.abs(p - t) <= 1) hit1++; if (p === t) exact++; if (bandOf(p) === bandOf(t)) band++; if (Math.abs(bandOf(p) - bandOf(t)) === 2) big++; mae += Math.abs(p - t); bias += p - t; }
      per[park] = { n: ds.length, spearman: round(sp, 3), hit1: round(hit1 / ds.length, 3) };
      all.n += ds.length; all.hit1 += hit1; all.exact += exact; all.band += band; all.big += big; all.mae += mae; all.bias += bias; all.sp.push(sp);
    }
    if (!all.n) return null;
    const res = all.res || [], mu = res.length ? res.reduce((a, b) => a + b, 0) / res.length : 0;
    const sdz = res.length ? Math.sqrt(res.reduce((a, b) => a + (b - mu) * (b - mu), 0) / res.length) : null;
    return { n: all.n, sdz: round(sdz, 2), spearman: round(all.sp.reduce((a, b) => a + b, 0) / all.sp.length, 3), hit1: round(all.hit1 / all.n, 3), exact: round(all.exact / all.n, 3), band: round(all.band / all.n, 3), bigMiss: round(all.big / all.n, 3), maeLevels: round(all.mae / all.n, 2), bias: round(all.bias / all.n, 2), perPark: per };
  };
  return { truth, ctx, preds, metrics, targets, to, models, refits, modelAt };
}

/* ---------- final fit on everything known ---------- */
export function finalFit({ priors, cal, sched, events, share, ap, hotels, tsa, wx, intl, variant, asOf }) {
  const truth = buildTruth(cal), ctx = { cal, sched, events, share, ap, hotels, tsa, wx, intl, prices: priceMaps(sched) };
  const pm = (park, z) => priors.levels[park].median * Math.exp(priors.parks[park].sigma * z);
  const rows = [], n1 = U.dnum(asOf);
  for (const park of PARK_KEYS) for (const d of Object.keys(truth[park])) {
    if (d >= asOf || U.dnum(d) < n1 - variant.window) continue;
    rows.push({ park, date: d, value: pm(park, truth[park][d].z), inputs: inputsFor(park, d, ctx, 0, variant.ly ? { lastYear: lastYearInput(park, d, truth, sched, cal, d) || undefined } : {}) });
  }
  const fitted = C.fit(rows, priors, { lambda: variant.lambda || 12, halfLifeDays: variant.halfLife || 365, minRows: 60, minLyRows: 60, exclude: variant.exclude || [] });
  const pr = Object.assign({}, priors, { fitted });
  const cuts = {};
  for (const park of PARK_KEYS) {
    const vals = [];
    for (let n = n1 - 365; n < n1; n++) { const d = U.dstr(n); if (!truth[park][d]) continue; vals.push(C.dayForecast(park, d, inputsFor(park, d, ctx, 7, variant.ly ? { lastYear: lastYearInput(park, d, truth, sched, cal, U.dstr(n - 7)) || undefined } : {}), pr).value); }
    if (vals.length >= 120) cuts[park] = C.levelCuts(vals);
  }
  return { fitted, cuts, rows: rows.length, truth };
}

export const VARIANTS = [
  { name: "prior" },
  { name: "fitAll", fit: true, window: 99999, halfLife: 365 },
  { name: "fitAllLy", fit: true, ly: true, window: 99999, halfLife: 365 },
  { name: "fit365Ly", fit: true, ly: true, window: 365, halfLife: 240 },
  { name: "fitAllLy_noHist", fit: true, ly: true, window: 99999, halfLife: 365, evalNoLy: true },
  { name: "lyWindowOnly", baseline: "lyw" }
];

async function main() {
  const t0 = Date.now();
  const priorsFile = path.join(DATA, "crowd_priors.json");
  const priors = readJson(priorsFile); if (!priors) throw new Error("data/crowd_priors.json missing");
  const base = Object.assign({}, priors, { fitted: null, calibration: {} });
  if (priors.levels && priors.priorCuts) for (const p of PARK_KEYS) base.levels[p] = Object.assign({}, priors.levels[p], { cuts: priors.priorCuts[p] });
  let ap;
  const cal = loadCalendar(), sched = loadSchedules(), events = readJson(path.join(DATA, "events.json"), []).filter(e => !(process.env.NO_FEST && e.type === "festival")), share = process.env.NO_SCHOOLS ? null : readJson(path.join(DATA, "schools", "school_share.json"), null), ap0 = readJson(path.join(DATA, "ap_blockouts.json"), null), hotels = loadHotels(), wx = process.env.NO_WX ? null : loadWx(), intl = process.env.USE_INTL ? loadIntl() : null, tsa = process.env.USE_TSA ? loadTsa() : null;  // opt-in: tested 2026-12, neutral (see data/tsa_README.md)
  ap = ap0;
  // Passholder block-outs repeat every holiday season, so with under a year of block-out history the fit would just credit the
  // holiday week's own effect to "blocked" (Jan 2027: 2026-only history gave AK -22% on blocked days). Leave the feature out
  // until the archive reaches back more than a year.
  if (ap && (!ap.from || ap.from > addDays(today(), -400)) && !process.env.FORCE_AP) { ap = null; log("fit_crowd: passholder block-out history starts " + ((ap0 && ap0.from) || "?") + "; feature left out until it covers a full year"); }
  if (!cal.mk || Object.keys(cal.mk).length < 400) { warn("fit_crowd: not enough Queue-Times history in the cache; nothing to do"); return { skipped: true }; }
  const from = arg("from", addDays(today(), -480)), to = arg("to", null);
  const bt = runBacktest({ priors: base, cal, sched, events, share, ap, hotels, tsa, wx, intl, from, to, variants: VARIANTS });
  const split = addDays(bt.to, -240);
  const periods = { all: [from, bt.to], early: [from, addDays(split, -1)], recent: [split, bt.to] };
  const report = { generated: new Date().toISOString(), truth: "Queue-Times actual crowd % re-ranked against the trailing 365 days per park (level = decile, band = levels 1-3 / 4-7 / 8-10)", refitEveryDays: REFIT_EVERY, periods, results: {} };
  for (const [pn, [a, b]] of Object.entries(periods)) {
    report.results[pn] = {};
    for (const h of HS) { report.results[pn][h] = {}; for (const V of VARIANTS) { const m = bt.metrics(V.name, h, a, b); if (m) report.results[pn][h][V.name] = m; } }
  }
  report.qtForecast = "not backtestable yet: Queue-Times shows only actuals for past days; its forecasts are archived nightly from " + today() + " and scored in data/scorecard.json";
  // console table
  for (const pn of Object.keys(periods)) {
    log(`\n=== ${pn} ${periods[pn].join("..")}`);
    log("variant".padEnd(18) + HS.map(h => `h=${h}: sp   ±1   band maeL bias`.padEnd(36)).join(""));
    for (const V of VARIANTS) log(V.name.padEnd(18) + HS.map(h => { const r = report.results[pn][h][V.name]; return (r ? `${r.spearman.toFixed(2)} ${r.hit1.toFixed(2)} ${r.band.toFixed(2)} ${r.maeLevels.toFixed(2)} ${r.bias.toFixed(2)}` : "n/a").padStart(25).padEnd(36); }).join(""));
  }
  // decision
  const R = report.results.all, cands = ["fitAllLy", "fit365Ly", "fitAll"];
  const score = v => (R[7][v] ? R[7][v].spearman + R[7][v].hit1 : -1);
  const best = cands.sort((a, b) => score(b) - score(a))[0];
  const better = HS.every(h => R[h][best] && R[h].prior && R[h][best].spearman > R[h].prior.spearman && R[h][best].hit1 >= R[h].prior.hit1);
  report.decision = { best, ship: better, rule: "ship only if the best fitted variant beats the prior on Spearman and is at least as good within one level at every horizon (h=1,7,30)" };
  log(`\nBest fitted variant: ${best}; ${better ? "SHIP (beats the prior at h=1/7/30)" : "keep the prior (did not beat it everywhere)"}  [${((Date.now() - t0) / 1000).toFixed(1)} s]`);
  if (argv.includes("--write")) {
    const acc = (v, h, maxH) => { const r = R[h][v]; return r && { maxH, hit1: r.hit1, band: r.band, spearman: r.spearman, sdz: r.sdz != null ? Math.min(1.5, r.sdz) : 1, n: r.n, basis: `${v} h=${h} rolling-origin backtest ${periods.all.join("..")} vs Queue-Times actuals re-ranked over the trailing year` }; };
    const out = JSON.parse(JSON.stringify(priors));
    if (!out.priorCuts) { out.priorCuts = {}; for (const p of PARK_KEYS) out.priorCuts[p] = priors.levels[p].cuts; }
    out.accuracy = out.accuracy || {};
    out.accuracy.prior = [acc("prior", 1, 3), acc("prior", 7, 14), acc("prior", 30, 75)];
    if (better) {
      const V = VARIANTS.find(v => v.name === best);
      const ff = finalFit({ priors: base, cal, sched, events, share, ap, hotels, tsa, wx, intl, variant: V, asOf: addDays(bt.to, 1) });
      out.fitted = ff.fitted; out.fittedVariant = best; out.fittedOn = { rows: ff.rows, through: bt.to, source: "Queue-Times crowd-calendar history (re-ranked; see tools/pipeline/CROWD_MODEL.md)" };
      for (const p of PARK_KEYS) if (ff.cuts[p]) out.levels[p].cuts = ff.cuts[p];
      out.accuracy.fitted = [acc(best, 1, 3), acc(best, 7, 14), acc(best, 30, 75)];
      if (V.ly && R[7][best + "_noHist"]) out.accuracy.fittedNoHist = [acc(best + "_noHist", 1, 3), acc(best + "_noHist", 7, 14), acc(best + "_noHist", 30, 75)].filter(Boolean);
      else if (V.ly && R[7].fitAllLy_noHist) out.accuracy.fittedNoHist = [acc("fitAllLy_noHist", 1, 3), acc("fitAllLy_noHist", 7, 14), acc("fitAllLy_noHist", 30, 75)];
      out.calibration = {};   // a new model starts with no bias calibration; the nightly scorer learns it again
    } else { out.fitted = null; for (const p of PARK_KEYS) out.levels[p].cuts = out.priorCuts[p]; }
    out.sources = Object.assign({}, out.sources, { queueTimes: "Used with the owner's permission (Nov 2026): fitted coefficients, cut points and the accuracy table come from Queue-Times crowd-calendar history (order only, re-ranked per park over the trailing year). No Queue-Times values are stored in this file." });
    out.generated = today();
    writeJson(priorsFile, out);
    writeJson(arg("report", path.join(DATA, "crowd_backtest.json")), report, { pretty: true });
    log(`Wrote ${path.relative(process.cwd(), priorsFile)} and the backtest report`);
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
export { main };

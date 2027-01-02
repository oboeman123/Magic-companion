#!/usr/bin/env node
/* One-off experiment (Jan 2027): post-holiday model fixes. Prints summaries only (run via the analyze workflow).
 *  A. Annual Pass block-out history: archived copies of the ThemePark IQ calendar (Wayback Machine) -> blocked-tier
 *     counts for past holiday seasons, and a compact list of the past dates found (derived dates only).
 *  B. Rolling-origin backtests of: current model; no passholder feature (2026-only history); heavy-rain term;
 *     New Year's Eve tag; combinations. Overall h=1/7/30 plus the Dec 18 - Jan 3 window. */
import path from "node:path";
import { DATA, PARK_KEYS, readJson, today, addDays, httpGet } from "./lib/util.mjs";
import { loadCalendar } from "./lib/qt.mjs";
import { loadSchedules } from "./lib/tpw.mjs";
import { loadWx } from "./lib/crowd_data.mjs";
import { loadHotels } from "./lib/hotels.mjs";
import { runBacktest } from "./fit_crowd.mjs";
import { parse as parseIQ } from "./ap_blockouts.mjs";

const IQ = "themeparkiq.com/disneyworld/tickets/blockout-calendar";
async function apHistory() {
  const out = { incredi: {}, sorcerer: {}, pirate: {}, pixie: {} };
  let snaps = [];
  const cdx = await httpGet(`https://web.archive.org/cdx/search/cdx?url=${IQ}&output=json&fl=timestamp,statuscode&filter=statuscode:200&collapse=timestamp:6`);
  if (cdx.ok) { try { snaps = JSON.parse(cdx.text).slice(1).map(r => r[0]); } catch (e) { /* none */ } }
  console.log("A. Wayback snapshots of the ThemePark IQ calendar (one per month):", snaps.join(" ") || "none (" + (cdx.error || cdx.status) + ")");
  for (const ts of snaps) {
    const r = await httpGet(`https://web.archive.org/web/${ts}id_/https://www.${IQ}`);
    if (!r.ok) { console.log("  ", ts, "fetch failed", r.error || r.status); continue; }
    const g = parseIQ(r.text); let n = 0;
    for (const t of Object.keys(g)) for (const [d, v] of Object.entries(g[t])) if (out[t][d] == null) { out[t][d] = v; n++; }
    const ks = Object.keys(g.pixie).sort();
    console.log("  ", ts, "covers", ks[0], "..", ks.at(-1), "new dates", n);
    await new Promise(res => setTimeout(res, 1500));
  }
  for (const season of [2023, 2024, 2025]) {
    const s = []; for (let d = `${season}-12-15`; d <= `${season + 1}-01-05`; d = addDays(d, 1)) { const k = ["sorcerer", "pirate", "pixie"].filter(t => out[t][d] === 1).length, known = out.pixie[d] != null; s.push(d.slice(5) + ":" + (known ? k : "?")); }
    console.log(`   ${season} holiday, lower tiers blocked:`, s.join(" "));
  }
  // compact past history (before our own archive starts) so it can be added to data/ap_blockouts.json
  const own = readJson(path.join(DATA, "ap_blockouts.json"), {}), start = own.from || "9999";
  for (const t of Object.keys(out)) {
    const ds = Object.keys(out[t]).filter(d => d < start).sort(); if (!ds.length) continue;
    const runs = []; let a = null, prev = null, v = null;
    for (const d of ds) { if (a && out[t][d] === v && addDays(prev, 1) === d) { prev = d; continue; } if (a) runs.push(`${a}..${prev}=${v}`); a = prev = d; v = out[t][d]; }
    runs.push(`${a}..${prev}=${v}`);
    console.log(`APHIST ${t} ${runs.join(",")}`);
  }
  return out;
}

function windowStats(bt, v, h, inWin) {
  let n = 0, hit = 0, mae = 0, bias = 0;
  for (const park of PARK_KEYS) {
    const pv = bt.preds[v] && bt.preds[v][h] && bt.preds[v][h][park]; if (!pv) continue;
    for (const d of Object.keys(pv)) { if (!inWin(d, park)) continue; const t = bt.truth[park][d]; if (!t) continue; const e = t.lvl - pv[d].level; n++; if (Math.abs(e) <= 1) hit++; mae += Math.abs(e); bias += e; }
  }
  return n ? `n${n} ±1 ${(hit / n).toFixed(2)} mae ${(mae / n).toFixed(2)} bias ${(bias / n).toFixed(2)}` : "n0";
}

async function main() {
  let hist = null;
  try { hist = await apHistory(); } catch (e) { console.log("A. failed:", e.message); }
  const priors = readJson(path.join(DATA, "crowd_priors.json")), base = Object.assign({}, priors, { fitted: null, calibration: {} });
  if (priors.priorCuts) for (const p of PARK_KEYS) base.levels[p] = Object.assign({}, priors.levels[p], { cuts: priors.priorCuts[p] });
  const cal = loadCalendar(), sched = loadSchedules(), events = readJson(path.join(DATA, "events.json"), []), share = readJson(path.join(DATA, "schools", "school_share.json"), null);
  const ap0 = readJson(path.join(DATA, "ap_blockouts.json"), null), hotels = loadHotels(), wx = loadWx();
  let apHist = null;
  if (hist && Object.keys(hist.pixie).some(d => d < (ap0.from || ""))) { apHist = JSON.parse(JSON.stringify(ap0)); for (const t of Object.keys(hist)) apHist.tiers[t] = Object.assign({}, hist[t], ap0.tiers[t]); }
  const from = addDays(today(), -480), V = [{ name: "fitAllLy", fit: true, ly: true, window: 99999, halfLife: 365 }];
  console.log("\nB. truth through", Object.keys(cal.mk).sort().at(-1), "| backtest from", from);
  const runs = [
    ["current (2026-only passholder data)", {}, ap0],
    ["no passholder feature", {}, null],
    ...(apHist ? [["passholder + archived history", {}, apHist]] : []),
    ["heavy rain", { USE_HEAVY: 1 }, ap0],
    ["New Year's Eve tag", { USE_NYE: 1 }, ap0],
    ["no passholder + heavy + NYE", { USE_HEAVY: 1, USE_NYE: 1 }, null],
    ...(apHist ? [["archived passholder + heavy + NYE", { USE_HEAVY: 1, USE_NYE: 1 }, apHist]] : [])
  ];
  const hol = d => { const md = d.slice(5); return md >= "12-18" || md <= "01-03"; };
  for (const [name, env, ap] of runs) {
    for (const k of ["USE_HEAVY", "USE_NYE"]) { if (env[k]) process.env[k] = "1"; else delete process.env[k]; }
    const t0 = Date.now();
    const bt = runBacktest({ priors: base, cal, sched, events, share, ap, hotels, tsa: null, wx, intl: null, from, to: null, variants: V });
    const m = h => { const r = bt.metrics("fitAllLy", h, from, bt.to); return r ? `sp ${r.spearman.toFixed(3)} ±1 ${r.hit1.toFixed(3)} mae ${r.maeLevels.toFixed(2)}` : "-"; };
    console.log(`\n## ${name}  [${((Date.now() - t0) / 1000).toFixed(0)} s]`);
    for (const h of [1, 7, 30]) console.log(`  all h=${h}: ${m(h)}`);
    for (const h of [1, 7]) console.log(`  holidays Dec18-Jan3 h=${h}: ${windowStats(bt, "fitAllLy", h, hol)} | 2026 only: ${windowStats(bt, "fitAllLy", h, d => d >= "2026-12-18")} | AK: ${windowStats(bt, "fitAllLy", h, (d, p) => p === "ak" && hol(d))} | Dec 31: ${windowStats(bt, "fitAllLy", h, d => d.slice(5) === "12-31")} | rainy days (>=10 mm): ${windowStats(bt, "fitAllLy", h, d => wx && wx[d] && wx[d].p >= 10)}`);
  }
}
main().catch(e => { console.error(e); process.exit(1); });

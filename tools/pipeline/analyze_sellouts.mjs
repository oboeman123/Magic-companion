/* One-off analysis: is "Lightning Lane sold out before the day starts" a valid crowd indicator?
 * Uses the schedule cache (CACHE/tpw/sched_compact.json: soldOut = headliner LLs marked unavailable at the last nightly fetch,
 * ~3:35 AM ET of that day or the day before), Queue-Times truth, and our archived day-before forecasts.
 * Prints summary statistics only (no raw data). */
import path from "node:path";
import { DATA, PARK_KEYS, readJson } from "./lib/util.mjs";
import { loadCalendar } from "./lib/qt.mjs";
import { loadSchedules } from "./lib/tpw.mjs";
import { C, buildTruth } from "./lib/crowd_data.mjs";
const sched = loadSchedules(), truth = buildTruth(loadCalendar()), priors = readJson(path.join(DATA, "crowd_priors.json"));
const issued = readJson(path.join(DATA, "archive", "issued.json"), {}), actuals = readJson(path.join(DATA, "archive", "actuals.json"), {});
const sp = (a, b) => a.length >= 8 ? Math.round(C.spearman(a, b) * 100) / 100 : null;
const rows = [];
for (const park of PARK_KEYS) for (const [d, r] of Object.entries(sched[park] || {})) {
  const hasLL = r && (r.multi != null || Object.keys(r.single || {}).length);
  if (!hasLL) continue;
  const so = r.soldOut || [], multi = so.some(s => /multi/i.test(s)) ? 1 : 0, n = so.filter(s => !/multi|premier/i.test(s)).length, nSingle = Object.keys(r.single || {}).length;
  const t = truth[park] && truth[park][d], f = issued[d] && issued[d][park] && issued[d][park][1], a = actuals[d] && actuals[d][park];
  const fz = f && f.lo != null ? (f.lo - Math.log(priors.levels[park].median)) / priors.parks[park].sigma : null;
  rows.push({ park, d, n, multi, nSingle, tz: t ? t.z : null, res: t && fz != null ? t.z - fz : null, resL: a && f ? a.l - f.l : null, dw: C.util.dowOf(d) });
}
const ds = rows.map(r => r.d).sort();
console.log(`park-days with Lightning Lane data: ${rows.length} (${ds[0]} .. ${ds[ds.length - 1]})`);
for (const park of PARK_KEYS) {
  const R = rows.filter(r => r.park === park), T = R.filter(r => r.tz != null), E = R.filter(r => r.res != null), L = R.filter(r => r.resL != null);
  const dist = {}; R.forEach(r => dist[r.n] = (dist[r.n] || 0) + 1);
  console.log(`\n${park}: days ${R.length}, single-LL rides listed ~${Math.round(R.reduce((s, r) => s + r.nSingle, 0) / (R.length || 1))}, sold-out count distribution ${JSON.stringify(dist)}, Multi Pass sold out on ${R.filter(r => r.multi).length} days`);
  console.log(`  vs actual crowd (Queue-Times z): n=${T.length} spearman(count)=${sp(T.map(r => r.n), T.map(r => r.tz))} spearman(multi)=${sp(T.map(r => r.multi), T.map(r => r.tz))}`);
  // weekday-adjusted: subtract per-weekday means
  const adj = (A, k) => { const m = {}; A.forEach(r => (m[r.dw] = m[r.dw] || []).push(r[k])); const mu = {}; for (const w in m) mu[w] = m[w].reduce((a, b) => a + b, 0) / m[w].length; return A.map(r => r[k] - mu[r.dw]); };
  if (T.length >= 8) console.log(`  same, weekday pattern removed: spearman(count)=${sp(adj(T, "n"), adj(T, "tz"))}`);
  console.log(`  vs OUR day-before forecast error (actual z - forecast z): n=${E.length} spearman(count)=${sp(E.map(r => r.n), E.map(r => r.res))} spearman(multi)=${sp(E.map(r => r.multi), E.map(r => r.res))}`);
  console.log(`  vs our level error (live truth): n=${L.length} spearman(count)=${sp(L.map(r => r.n), L.map(r => r.resL))}`);
}
const T = rows.filter(r => r.tz != null), E = rows.filter(r => r.res != null);
const within = (A, k) => { const m = {}; A.forEach(r => (m[r.park] = m[r.park] || []).push(r[k])); const mu = {}; for (const p in m) mu[p] = m[p].reduce((a, b) => a + b, 0) / m[p].length; return A.map(r => r[k] - mu[r.park]); };
console.log(`\nALL PARKS (counts centred per park): vs crowd n=${T.length} spearman=${sp(within(T, "n"), T.map(r => r.tz))}; vs our forecast error n=${E.length} spearman=${sp(within(E, "n"), E.map(r => r.res))}`);

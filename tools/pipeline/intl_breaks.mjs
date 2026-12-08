/* Builds data/intl_breaks.json: for each day 2023-2028, an index 0-1 of how many INTERNATIONAL visitors are likely free to travel
 * (school holidays in the UK, Canada, Brazil, Latin America and continental Europe, weighted by their rough share of Orlando's overseas visitors).
 * Rules are approximate (national patterns, not every district) and fixed in code so they extend to future years. No network needed. */
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT, DATA, writeJson } from "./lib/util.mjs";
const U = createRequire(import.meta.url)(path.join(ROOT, "src/js/05-crowd-model.js")).util;
const W = { uk: 0.34, ca: 0.28, br: 0.14, la: 0.14, eu: 0.10 };           // rough shares of overseas/Canadian leisure visitors
const dn = (y, m, d) => U.dnum(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
const mondayIn = (y, m, d0, d1) => { for (let d = d0; d <= d1; d++) if (U.dowOf(U.dstr(dn(y, m, d))) === 1) return dn(y, m, d); };
const lastMonday = (y, m, last) => { for (let d = last; d > last - 7; d--) if (U.dowOf(U.dstr(dn(y, m, d))) === 1) return dn(y, m, d); };
const lvl = {}; const put = (c, a, b, v) => { for (let n = a; n <= b; n++) { const k = U.dstr(n); lvl[k] = lvl[k] || {}; lvl[k][c] = Math.max(lvl[k][c] || 0, v); } };
for (let y = 2023; y <= 2028; y++) {
  const E = U.easter(y);
  // UK (England): half-terms (Mon-Fri + weekends around), Easter fortnight, summer, Christmas
  for (const [m, a, b] of [[2, 12, 18], [10, 23, 29]]) { const s = mondayIn(y, m, a, b); put("uk", s - 2, s + 6, 1); }
  { const s = lastMonday(y, 5, 31); put("uk", s - 2, s + 6, 1); }
  put("uk", E - 13 - 2, E + 1, 1); put("uk", dn(y, 7, 20), dn(y, 8, 31), 1); put("uk", dn(y, 12, 20), dn(y + 1, 1, 3), 1);
  // Canada: Ontario March Break (+ Quebec early March), Christmas, summer, Easter long weekend
  { const s = mondayIn(y, 3, 10, 16); put("ca", s - 2, s + 6, 1); const q = mondayIn(y, 3, 1, 7) || s; put("ca", q - 2, q + 6, 0.5); }
  put("ca", dn(y, 12, 21), dn(y + 1, 1, 4), 1); put("ca", dn(y, 7, 1), dn(y, 8, 31), 0.7); put("ca", E - 2, E + 1, 0.6);
  // Brazil: Carnival, July holidays, summer holidays
  put("br", E - 50, E - 46, 0.7); put("br", dn(y, 7, 1), dn(y, 7, 31), 1); put("br", dn(y, 12, 15), dn(y + 1, 1, 31), 0.7);
  // Latin America (Colombia, Mexico, Argentina...): Semana Santa, mid-year, year end
  put("la", E - 7, E, 1); put("la", dn(y, 7, 1), dn(y, 8, 20), 0.6); put("la", dn(y, 12, 20), dn(y + 1, 1, 10), 0.8);
  // Continental Europe (Germany, France, Spain...): Easter, Whitsun, summer, autumn, Christmas
  put("eu", E - 7, E + 7, 0.7); put("eu", E + 49, E + 51, 0.5); put("eu", dn(y, 7, 15), dn(y, 8, 31), 0.6); put("eu", dn(y, 10, 20), dn(y, 11, 3), 0.5); put("eu", dn(y, 12, 20), dn(y + 1, 1, 5), 1);
}
const days = {}; for (const [d, o] of Object.entries(lvl)) if (d >= "2023-01-01" && d <= "2028-12-31") days[d] = Math.round(Object.entries(W).reduce((s, [c, w]) => s + w * (o[c] || 0), 0) * 1000) / 1000;
const out = {}; for (let n = dn(2023, 1, 1); n <= dn(2028, 12, 31); n++) { const k = U.dstr(n); out[k] = days[k] || 0; }
writeJson(path.join(DATA, "intl_breaks.json"), { v: 1, note: "Approximate national school-holiday index (0-1) for overseas/Canadian visitors; weights " + JSON.stringify(W), days: out });
const v = Object.values(out); console.log(v.length, "days, mean", (v.reduce((a, b) => a + b, 0) / v.length).toFixed(3), "max", Math.max(...v));
for (const d of ["2026-03-17", "2026-04-02", "2026-07-15", "2026-09-15", "2026-10-28", "2026-12-26"]) console.log(d, out[d]);

/* Miss explainer: for the biggest day-before misses, list what was going on that day (weekday, festival, party night,
 * school-break share, pass blockouts, holiday rules, hours), and over the last ~90 days find day types where the forecast
 * is consistently too low or too high. Output is plain text lines for the nightly notes: a missing rule shows up here before
 * anyone has to spot it. */
import { C, inputsFor } from "./crowd_data.mjs";
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dowOf = d => new Date(d + "T12:00:00Z").getUTCDay();
export function dayFlags(park, d, ctx, priors) {
  const fx = C.features(park, d, inputsFor(park, d, ctx, 1, {}), priors), x = fx.x, ev = fx.meta.ev || {}, w = dowOf(d), we = w === 0 || w === 6, fl = [];
  fl.push(we ? "weekend" : w === 5 ? "Friday" : "weekday");
  if (ev.festival) fl.push(we || w === 5 ? "festival weekend" : "festival weekday");
  if (x.party || ev.party) fl.push("party night");
  if (x.afterHours) fl.push("After Hours night");
  if (x.schoolFL != null) fl.push(x.schoolFL >= 0.5 ? "Florida schools mostly out" : x.schoolFL >= 0.15 ? "some Florida schools out" : "Florida schools in session");
  if (x.schoolAdj >= 0.5) fl.push("bridge day (next/previous weekday off)");
  if (x.schoolOne >= 0.5) fl.push("isolated day off");
  if (x.apBlk >= 0.66) fl.push("passholder tiers blocked");
  for (const t of fx.meta.tags || []) fl.push("rule: " + t.key);
  return { flags: fl, fx };
}
export function explainMisses(rows, ctx, priors, name) {
  const out = [];
  for (const r of rows.slice().sort((a, b) => Math.abs(b.al - b.pl) - Math.abs(a.al - a.pl)).filter(r => Math.abs(r.al - r.pl) >= 3).slice(0, 6)) {
    const { flags, fx } = dayFlags(r.park, r.date, ctx, priors), s = fx.meta.sched || {};
    const hrs = s.known ? `, hours ${Math.round(s.open)}-${Math.round(s.close > 24 ? s.close - 24 : s.close)}${s.earlyEntry ? ", early entry" : ""}${s.extEvening ? ", extended evening" : ""}` : "";
    out.push(`${name(r.park)} ${r.date} (${DOW[dowOf(r.date)]}): forecast ${r.pl}, actual ${r.al} (${r.al > r.pl ? "busier" : "quieter"} than forecast). Context: ${flags.join("; ")}${hrs}`);
  }
  return out;
}
// day types with a consistent error: groups of >= 4 scored park-days whose mean signed error is >= 1 level
export function errorPatterns(rows, ctx, priors, name) {
  const g = {};
  for (const r of rows) {
    const { flags } = dayFlags(r.park, r.date, ctx, priors);
    for (const f of new Set(flags)) for (const k of [f, name(r.park) + ": " + f]) { const e = (g[k] = g[k] || { n: 0, s: 0 }); e.n++; e.s += r.al - r.pl; }
  }
  return Object.entries(g).filter(([, e]) => e.n >= 4 && Math.abs(e.s / e.n) >= 1).sort((a, b) => Math.abs(b[1].s / b[1].n) * Math.sqrt(b[1].n) - Math.abs(a[1].s / a[1].n) * Math.sqrt(a[1].n)).slice(0, 8)
    .map(([k, e]) => `${k}: forecast too ${e.s > 0 ? "low" : "high"} by ${Math.abs(e.s / e.n).toFixed(1)} levels on average (n=${e.n})`);
}

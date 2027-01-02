/* Turning Queue-Times crowd-calendar history and ThemeParks.wiki schedules into MC.crowd training rows and inputs.
 *
 * MAPPING (Queue-Times % -> our scale). Queue-Times publishes a daily crowd % per park that ranks each day against
 * every day since 2014, so it drifts down year after year (MK yearly mean 70 in 2022, 31 in 2026). We therefore use
 * only its ORDER: each day is re-ranked against the trailing 365 days of actuals for that park (past only, so a row
 * never sees the future):
 *     r = (days below + half the ties + 0.5) / (window + 1)        (0..1, the day's percentile over the last year)
 *     z = PhiInv(r)                                                   (normal score)
 *     level 1-10 = ceil(10 r)                                         (this park's own deciles over the last year)
 *     value (minutes) = levels[park].median * exp(parks[park].sigma * z)   (MC.crowd's ThemeParks.wiki-minute scale)
 * The median/sigma pair is calibrated against ThemeParks.wiki day values (nightly, see calibrateScale in nightly.mjs).
 * None of this leaves the pipeline as per-day data: only fitted coefficients, cut points and scores are committed. */
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT, DATA, PARK_KEYS, readJson } from "./util.mjs";
const require = createRequire(import.meta.url);
export const C = require(path.join(ROOT, "src/js/05-crowd-model.js"));
const U = C.util;

export const MIN_WINDOW = 120;
// truth[park][date] = {pct, r, z, lvl}; uses actual (non-forecast) cells only
export function buildTruth(cal) {
  const truth = {};
  for (const park of PARK_KEYS) {
    truth[park] = {};
    const cells = (cal && cal[park]) || {};
    const days = Object.keys(cells).filter(d => !cells[d].f && cells[d].pct != null).sort();
    const pct = new Map(days.map(d => [U.dnum(d), cells[d].pct]));
    for (const d of days) {
      const n = U.dnum(d), v = pct.get(n), w = [];
      for (let k = n - 364; k <= n; k++) if (pct.has(k)) w.push(pct.get(k));
      if (w.length < MIN_WINDOW) continue;
      truth[park][d] = { pct: v, ...rankOf(v, w) };
    }
  }
  return truth;
}
export function rankOf(v, window) {
  let below = 0, eq = 0; for (const x of window) { if (x < v) below++; else if (x === v) eq++; }
  const r = (below + eq / 2 + 0.5) / (window.length + 1);
  return { r, z: U.normInv(r), lvl: Math.min(10, Math.max(1, Math.ceil(r * 10))) };
}
// Rank a Queue-Times FORECAST % against the 365 days of actuals before `asOf` (what we would know that night).
export function rankForecast(cal, park, pctValue, asOf) {
  const cells = (cal && cal[park]) || {}, n = U.dnum(asOf), w = [];
  for (let k = n - 365; k < n; k++) { const c = cells[U.dstr(k)]; if (c && !c.f && c.pct != null) w.push(c.pct); }
  return w.length >= MIN_WINDOW ? rankOf(pctValue, w) : null;
}

// Party / special-event status of a day (MK Christmas & Halloween parties), from the TPW schedule or QT periods.
function isParty(park, d, sched, cal) {
  const s = sched && sched[park] && sched[park][d];
  if (s && s.op) return (s.ev || []).some(e => /special ticketed/i.test(e[1] || "") && +String(s.op[1]).slice(11, 13) <= 20);
  const q = cal && cal[park] && cal[park][d];
  if (q) { const reg = q.periods.find(p => !p[0]); return q.periods.some(p => /special ticketed/i.test(p[0] || "")) && reg && +reg[2].slice(0, 2) <= 20 && +reg[2].slice(0, 2) > 6; }
  return false;
}
// History features for MC.crowd (z units): ly = aligned day last year, lyw = mean of last year's same-weekday days
// within +-2 weeks with the same party status, z2w = the same two years back. asOf limits what may be used.
export function lastYearInput(park, d, truth, sched, cal, asOf) {
  const T = truth[park] || {}, known = x => T[x] && (!asOf || x < asOf);
  const party = isParty(park, d, sched, cal);
  const win = years => {
    const a = C.lyDate(d, years), vals = [];
    for (let k = -14; k <= 14; k += 7) { const x = U.dstr(U.dnum(a) + k); if (known(x) && isParty(park, x, sched, cal) === party) vals.push(T[x].z); }
    return vals.length >= 2 ? vals.reduce((p, q) => p + q, 0) / vals.length : null;
  };
  const a1 = C.lyDate(d, 1), out = { z: known(a1) ? T[a1].z : null, zw: win(1), z2w: win(2) };
  return out.z == null && out.zw == null && out.z2w == null ? null : out;
}

// Schedule input for MC.crowd: ThemeParks.wiki archive first, Queue-Times calendar periods as a fallback (older years).
export function scheduleInput(park, d, sched, cal) {
  const s = sched && sched[park] && sched[park][d];
  if (s && s.op) return { open: s.op[0], close: s.op[1], events: (s.ev || []).filter(e => e[0] === "TICKETED_EVENT").map(e => ({ type: e[0], description: e[1], start: e[2], end: e[3] })) };
  const q = cal && cal[park] && cal[park][d];
  if (q && q.periods && q.periods.length) {
    const reg = q.periods.find(p => !p[0]); if (!reg) return null;
    return { open: reg[1], close: reg[2], events: q.periods.filter(p => p[0]).map(p => ({ type: "TICKETED_EVENT", description: p[0], start: p[1], end: p[2] })) };
  }
  return null;
}
export function priceMaps(sched) {
  const out = {};
  for (const park of PARK_KEYS) { out[park] = {}; for (const [d, r] of Object.entries((sched && sched[park]) || {})) if (r.multi != null) out[park][d] = r.multi; }
  return out;
}
// Full MC.crowd inputs as knowable `h` days ahead (LL prices are posted ~22 days ahead).
export function inputsFor(park, d, ctx, h, extra) {
  const inp = { events: ctx.events || null, horizonDays: h };
  const sh = schoolInput(ctx.share, d); if (sh) inp.school = sh;
  const ap = apInput(ctx.ap, d); if (ap) inp.ap = ap;
  if (ctx.intl && ctx.intl[d] != null) inp.intl = ctx.intl[d];
  if (ctx.wx) { const w = h <= 7 ? ctx.wx[d] : null; inp.weather = w ? wxIn(w) : wxClim(ctx.wx, d); }
  const ts = tsaInput(ctx.tsa, d); if (ts) inp.tsa = ts;
  if (ctx.hotels && ctx.hotels[d] != null) inp.hotel = { rel: ctx.hotels[d] };
  const s = scheduleInput(park, d, ctx.sched, ctx.cal);
  if (s) inp.schedule = s;
  const r = ctx.sched && ctx.sched[park] && ctx.sched[park][d];
  if (r && r.multi != null && h <= 22) { const med = C.llMedian10(ctx.prices[park], d); if (med) inp.ll = { multi: r.multi, median10: med }; }
  return Object.assign(inp, extra || {});
}

// Daily weighted share of likely visitors on school break (data/schools/school_share.json; calendars are published months ahead, so it is knowable at any horizon).
export function schoolInput(share, d) {
  if (!share) return null;
  const i = U.dnum(d) - U.dnum(share.from);
  if (i < 0 || i >= share.days || share.fl[i] == null) return null;
  return { fl: share.fl[i], oth: share.oth[i], cov: share.othCov[i], adj: share.adj ? share.adj[i] : null, all: share.all ? share.all[i] : null, one: share.one ? share.one[i] : null };
}

// Annual Pass block-outs known for day d (ap = data/ap_blockouts.json): how many of Sorcerer/Pirate/Pixie Dust are blocked, whether all are,
// and whether d falls 1-3 days after a day with >= 2 of them blocked (the unblocked surge). Null outside the file's date range.
export function apInput(ap, d) {
  if (!ap || !ap.tiers || d < ap.from || d > ap.to) return null;
  const n = day => ["sorcerer", "pirate", "pixie"].reduce((a, t) => a + (ap.tiers[t][day] || 0), 0);
  const blk = n(d); let post = false;
  if (blk < 2) for (let k = 1; k <= 3 && !post; k++) { const e = U.dstr(U.dnum(d) - k); if (e >= ap.from && n(e) >= 2) post = true; }
  return { blk, all: blk === 3, post };
}

// MCO airport screening volume (TSA FOIA throughput, people screened per day) as a seasonal template. People leave ~3 days after the
// park day on average, so the value for park day d is the volume on d+3 of past years, aligned by weekday (364-day steps), as a deviation
// from that year's trailing-365-day mean after removing the weekday pattern. Needs no current data (screening counts arrive ~3 weeks late).
let _tsaCache = null;
export function loadTsa(file) {
  const j = readJson(file || path.join(DATA, "tsa_mco.json"), null); if (!j || !j.pax) return null;
  const ds = Object.keys(j.pax).filter(d => j.pax[d] > 1000).sort(), lx = new Map(ds.map(d => [U.dnum(d), Math.log(j.pax[d])])), dev = new Map(), byDow = [[], [], [], [], [], [], []];
  const nums = [...lx.keys()].sort((a, b) => a - b);
  let sum = 0, n = 0; const win = [];
  for (const k of nums) { win.push(k); sum += lx.get(k); n++; while (win[0] < k - 364) { sum -= lx.get(win.shift()); n--; } if (n >= 300) { const v = lx.get(k) - sum / n; dev.set(k, v); if (k >= U.dnum("2023-01-01")) byDow[U.dowOf(U.dstr(k))].push(v); } }
  const mean = a => a.reduce((p, q) => p + q, 0) / (a.length || 1), dm = byDow.map(mean), adj = new Map();
  for (const [k, v] of dev) adj.set(k, v - dm[U.dowOf(U.dstr(k))]);
  const all = [...adj].filter(([k]) => k >= U.dnum("2023-01-01")).map(([, v]) => v), sd = Math.sqrt(mean(all.map(v => v * v)));
  return { adj, sd: sd || 0.1, last: nums[nums.length - 1] };
}
export function tsaInput(tsa, d, asOf, lag = 3) {
  if (!tsa) return null;
  const vals = [], n = U.dnum(d);
  for (let y = 1; y <= 3; y++) { const a = n - 364 * y + lag; if (a < U.dnum("2023-01-01") || (a > tsa.last)) continue; if (asOf && a > U.dnum(asOf) - 21) continue; if (tsa.adj.has(a)) vals.push(tsa.adj.get(a)); }
  return vals.length ? { z: vals.reduce((p, q) => p + q, 0) / vals.length / tsa.sd } : null;
}

export function loadWx() { const j = readJson(path.join(DATA, "weather.json"), null); return j && j.days ? j.days : null; }
export function loadIntl() { const j = readJson(path.join(DATA, "intl_breaks.json"), null); return j && j.days ? j.days : null; }

// Weather as the model's inputs. Forecast days (h <= 7) use the day's own forecast; farther out the typical weather for that time of year
// (mean over saved days within +-10 days of the same calendar date), so the far forecast is not biased by training on rainy/hot days.
const wxIn = w => ({ rain: w.r != null ? w.r : (w.p > 2 ? 0.7 : w.p > 0.2 ? 0.4 : 0.1), thunder: w.t, feelsMax: w.f, mm: w.p });
const _clim = new WeakMap();
export function wxClim(wx, d) {
  let c = _clim.get(wx); if (!c) { c = {}; _clim.set(wx, c); }
  const md = d.slice(5); if (c[md]) return c[md];
  const n = U.dnum(d), acc = { r: 0, t: 0, f: 0, k: 0 };
  for (const k of Object.keys(wx)) { const dd = Math.abs(((U.dnum(k) - n) % 365 + 365) % 365); if (Math.min(dd, 365 - dd) <= 10) { const x = wxIn(wx[k]); acc.r += x.rain; acc.t += x.thunder; acc.f += x.feelsMax; acc.k++; } }
  return (c[md] = acc.k >= 5 ? { rain: acc.r / acc.k, thunder: acc.t / acc.k, feelsMax: acc.f / acc.k } : undefined);
}

/* MC.rides — hourly wait predictions for every ride (Magic Companion v2).
 * Pure functions only: no DOM, no fetch, no storage. Runs in the browser and in Node 20 (pipeline/backtest).
 *
 * Model (ride-hourly research, Nov 2026 backtest):
 *   1. Baseline curve per ride and day type (day type = the park's published closing hour, "c21"; "*" = all days),
 *      baked by tools/pipeline/bake_ride_curves.mjs as medians of >= 3 days (data/ride_curves.json).
 *   2. Day factor: the crowd model's forecast day value / the curve's reference index (ref[type]).
 *   3. Optional, before about 10:30: average with ThemeParks.wiki's own /live "forecast" points when present.
 *   4. Live correction: each ride's observed/predicted ratio, pulled toward the park ratio with 2 hours' weight,
 *      then moved only 75% of the way from 1 (shrinkage), applied to the rest of the day.
 *   Backtest (held-out days): 5.3 min average miss live-corrected (7.7 for headliners); the predicted best hour was one
 *   of the actual two lowest hours 84% of the time. All figures are re-measured by the nightly pipeline.
 */
(function (root) {
  "use strict";
  var _c = null;
  var SHRINK = 0.75, PULL_HOURS = 2;
  function C() { return _c || { p: {}, band: { pre: [[999, 0.6, 1.4]], live: [[999, 0.7, 1.3]] } }; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function code(park) { return String(park || "").toUpperCase(); }
  function r5(w) { return w == null ? null : w < 5 ? Math.max(0, Math.round(w)) : Math.round(w / 5) * 5; }
  function fmtHour(h) {
    h = ((Math.floor(h) % 24) + 24) % 24;
    return (h % 12 === 0 ? 12 : h % 12) + " " + (h < 12 ? "AM" : "PM");
  }
  function dayType(closeHour) { return closeHour == null ? "*" : "c" + (closeHour < 10 ? "0" : "") + (Math.floor(closeHour) % 24); }

  // Curve record for a ride: {type, h0, n, w:[...], e, ref}. Falls back to the all-days curve.
  function curveFor(rideId, park, dt) {
    var P = C().p[code(park)]; if (!P || !rideId) return null;
    var rec = P.r[String(rideId).slice(0, 8)]; if (!rec) return null;
    var t = dt && rec[1][dt] ? dt : "*", arr = rec[1][t]; if (!arr) return null;
    return { type: t, h0: arr[0], n: arr[1], w: arr.slice(2), e: rec[0], ref: P.ref[t] || P.ref["*"] || null, all: rec[1]["*"] };
  }
  function has(rideId, park) { return !!curveFor(rideId, park, "*"); }
  // value at clock hour h from a curve array, interpolating gaps and holding the ends
  function at(cv, h) {
    if (!cv) return null;
    var i = h - cv.h0, w = cv.w;
    if (i >= 0 && i < w.length && w[i] != null) return w[i];
    var lo = null, hi = null, k;
    for (k = Math.min(i, w.length) - 1; k >= 0; k--) if (w[k] != null) { lo = k; break; }
    for (k = Math.max(i, -1) + 1; k < w.length; k++) if (w[k] != null) { hi = k; break; }
    if (lo != null && hi != null) return w[lo] + (w[hi] - w[lo]) * (i - lo) / (hi - lo);
    return lo != null ? w[lo] : hi != null ? w[hi] : null;
  }
  // The typed curve, with hours it lacks filled from the all-days curve (rescaled to the typed curve's level).
  function baseAt(cv, h) {
    if (!cv) return null;
    var inRange = h >= cv.h0 && h < cv.h0 + cv.w.length;
    if (inRange || cv.type === "*" || !cv.all) return at(cv, h);
    var all = { h0: cv.all[0], w: cv.all.slice(2) }, s1 = 0, s2 = 0;
    for (var k = 0; k < cv.w.length; k++) { var a = cv.w[k], b = at(all, cv.h0 + k); if (a != null && b != null) { s1 += a; s2 += b; } }
    var v = at(all, h);
    return v == null ? at(cv, h) : v * (s2 > 0 ? clamp(s1 / s2, 0.4, 2.5) : 1);
  }
  function band(w, phase) {
    var B = C().band[phase === "live" ? "live" : "pre"] || [[999, 0.6, 1.4]];
    for (var i = 0; i < B.length; i++) if (w <= B[i][0]) return [B[i][1], B[i][2]];
    return [B[B.length - 1][1], B[B.length - 1][2]];
  }

  // Day factor from the crowd forecast: crowd day value (minutes) / the curve's reference index.
  function dayFactor(park, crowdValue, dayInfo) {
    var P = C().p[code(park)]; if (!P || !(crowdValue > 0)) return 1;
    var t = dayType(dayInfo && dayInfo.closeHour != null ? dayInfo.closeHour : dayInfo && dayInfo.close);
    var ref = P.ref[t] || P.ref["*"];
    return ref ? clamp(crowdValue / ref, 0.45, 2.2) : 1;
  }

  /* predictDay(rideId, park, dayInfo, dayFactor, opts) -> [{hour, wait, raw, lo, hi}] from opening to close
   *   dayInfo: {open, close} decimal park-local hours (close may exceed 24), closeHour optional
   *   opts: {phase: "pre"|"live", tpwForecast: [[hour, wait]...], now: decimal hour (TPW blend only before 10:30)} */
  function predictDay(rideId, park, dayInfo, factor, opts) {
    opts = opts || {};
    if (!dayInfo || dayInfo.open == null || dayInfo.close == null) return [];
    var close = dayInfo.close <= dayInfo.open ? dayInfo.close + 24 : dayInfo.close;
    var cv = curveFor(rideId, park, dayType(dayInfo.closeHour != null ? dayInfo.closeHour : close));
    var tpw = {};
    (opts.tpwForecast || []).forEach(function (p) { if (p && p[1] != null) tpw[p[0]] = p[1]; });
    var useTpw = opts.tpwForecast && opts.tpwForecast.length && (opts.now == null || opts.now < 10.5);
    var f = factor > 0 ? factor : 1, out = [];
    for (var h = Math.floor(dayInfo.open); h < close; h++) {
      var b = baseAt(cv, h % 24), v = b == null ? null : b * f;
      if (useTpw && tpw[h % 24] != null) v = v == null ? tpw[h % 24] : (v + tpw[h % 24]) / 2;
      if (v == null) { out.push({ hour: h, wait: null, raw: null, lo: null, hi: null }); continue; }
      var bd = band(v, opts.phase);
      out.push({ hour: h, wait: r5(v), raw: Math.round(v * 10) / 10, lo: r5(v * bd[0]), hi: r5(v * bd[1]) });
    }
    return out;
  }

  /* liveCorrect(pred, observed, parkRatio, now) -> {pred, ratio, rideRatio, hours, live}
   *   observed: [{hour, wait}] hourly means seen so far today (decimal or whole hours; each entry ~ one hour of data,
   *             or pass {hour, wait, weight} with weight = hours of data); parkRatio: park-level observed/forecast. */
  function liveCorrect(pred, observed, parkRatio, now) {
    var pr = parkRatio > 0 ? clamp(parkRatio, 0.35, 2.8) : 1, so = 0, sp = 0, hrs = 0;
    var byHour = {}; pred.forEach(function (p) { byHour[p.hour] = p; });
    (observed || []).forEach(function (o) {
      if (!o || o.wait == null) return;
      var p = byHour[Math.floor(o.hour)]; if (!p || p.raw == null) return;
      var wt = o.weight != null ? o.weight : 1;
      so += o.wait * wt; sp += p.raw * wt; hrs += wt;
    });
    var rr = sp > 0 ? clamp(so / Math.max(1, sp), 0.3, 3) : null;
    var pulled = rr == null ? pr : (hrs * rr + PULL_HOURS * pr) / (hrs + PULL_HOURS);
    var ratio = 1 + SHRINK * (pulled - 1);
    var out = pred.map(function (p) {
      if (p.raw == null || (now != null && p.hour + 1 <= now)) return Object.assign({}, p);
      var v = p.raw * ratio, bd = band(v, "live");
      return { hour: p.hour, wait: r5(v), raw: Math.round(v * 10) / 10, lo: r5(v * bd[0]), hi: r5(v * bd[1]) };
    });
    return { pred: out, ratio: Math.round(ratio * 100) / 100, rideRatio: rr == null ? null : Math.round(rr * 100) / 100, hours: Math.round(hrs * 10) / 10, live: hrs > 0 || pr !== 1 };
  }

  /* bestTimes(remaining, opts) -> {best:[{hour, wait}], call, code, until, saving}
   *   remaining: predictions (any hours; only hours after `now` count); opts: {now, current (posted wait now), open}
   *   code: "now" (ride now), "wait" (wait until a better hour), "plan" (no live wait: best hours only), "none" */
  function bestTimes(remaining, opts) {
    opts = opts || {};
    var now = opts.now, cur = opts.current;
    var fut = (remaining || []).filter(function (p) { return p.wait != null && (now == null || p.hour + 1 > now + 0.25); });
    if (!fut.length) return { best: [], call: "", code: "none" };
    var sorted = fut.slice().sort(function (a, b) { return a.raw - b.raw || a.hour - b.hour; });
    var b0 = sorted[0], best = [b0];
    // a second highlighted hour only when it sits next to the best one and is nearly as good
    var nb = fut.filter(function (p) { return Math.abs(p.hour - b0.hour) === 1 && p.raw - b0.raw <= 5; }).sort(function (a, b) { return a.raw - b.raw; })[0];
    if (nb) best.push(nb);
    best.sort(function (a, b) { return a.hour - b.hour; });
    var span = fmtHour(best[0].hour) + "–" + fmtHour(best[best.length - 1].hour + 1);
    var res = { best: best.map(function (p) { return { hour: p.hour, wait: p.wait }; }), bestWait: b0.wait, bestHour: b0.hour, span: span };
    if (cur == null || now == null) {
      res.code = "plan"; res.call = "Best bet: " + span + ", about " + b0.wait + " min";
      return res;
    }
    var next3 = fut.filter(function (p) { return p.hour < now + 3; });
    var min3 = next3.length ? Math.min.apply(null, next3.map(function (p) { return p.raw; })) : Infinity;
    var saving = Math.round(cur - b0.raw), far = b0.hour - now > 4;
    var worth = saving >= Math.max(10, 0.2 * cur) && (!far || (saving >= 15 && saving >= 0.3 * cur));
    if (cur <= min3 + 5 || !worth || b0.hour <= now) {
      res.code = "now"; res.call = "Ride now"; res.saving = 0;
      res.why = cur <= b0.raw + 5 ? "Waits shouldn’t get much shorter today" : !worth && saving >= 10 ? "Waiting until " + fmtHour(b0.hour) + " saves only about " + saving + " min" : "Close to the low for the next few hours";
    } else {
      res.code = "wait"; res.until = b0.hour; res.saving = saving;
      res.call = "Wait until " + fmtHour(b0.hour); res.why = "About " + b0.wait + " min then, " + saving + " min less than now";
    }
    return res;
  }

  /* trend(samples, nowMs) -> {dir: "up"|"down"|"flat", per30, text} from [{t: epoch ms, wait}] of this ride today */
  function trend(samples, nowMs) {
    var t1 = nowMs || (samples.length ? samples[samples.length - 1].t : 0);
    var s = (samples || []).filter(function (x) { return x && x.wait != null && x.t >= t1 - 75 * 60e3 && x.t <= t1 + 60e3; });
    if (s.length < 2 || s[s.length - 1].t - s[0].t < 15 * 60e3) return { dir: "flat", per30: 0, text: "", known: false };
    var mt = 0, mw = 0; s.forEach(function (x) { mt += x.t; mw += x.wait; }); mt /= s.length; mw /= s.length;
    var num = 0, den = 0; s.forEach(function (x) { num += (x.t - mt) * (x.wait - mw); den += (x.t - mt) * (x.t - mt); });
    var per30 = den > 0 ? num / den * 30 * 60e3 : 0, dir = per30 >= 4 ? "up" : per30 <= -4 ? "down" : "flat";
    return { dir: dir, per30: Math.round(per30), known: true, text: dir === "up" ? "Rising" : dir === "down" ? "Falling" : "Steady" };
  }

  // Good / Fair / Rough. phase: "live" (corrected from today's waits), "today", "plan" (future day).
  function confidence(rideId, park, phase) {
    var cv = curveFor(rideId, park, "*");
    if (!cv || cv.n < 3) return { word: "Rough", note: "Little history for this ride yet" };
    var e = cv.e == null ? 40 : cv.e;
    if (phase === "live") return e <= 40 ? { word: "Good", note: "Tuned to today’s waits: usually within about 5 min (8 for big rides)" } : { word: "Fair", note: "Tuned to today’s waits, but this ride swings a lot" };
    if (e <= 40) return { word: "Fair", note: "Usually within about 8–9 min (13–18 for big rides) before the day starts" };
    return { word: "Rough", note: "This ride’s waits vary a lot from day to day" };
  }

  // What this ride's posted wait usually is at clock hour h (median of recent days of the same type, unscaled).
  function usual(rideId, park, hour, dt) {
    var cv = curveFor(rideId, park, dt || "*"); if (!cv) return null;
    var v = baseAt(cv, Math.floor(hour) % 24);
    return v == null ? null : Math.round(v);
  }

  // Park-level ratio from a snapshot of current waits: sum(posted) / sum(expected at this hour), rides with curves only.
  function snapshotRatio(rides, park, hour, dayInfo, factor) {
    var dt = dayType(dayInfo && (dayInfo.closeHour != null ? dayInfo.closeHour : dayInfo.close)), so = 0, se = 0, n = 0;
    (rides || []).forEach(function (r) {
      if (r == null || r.wait == null) return;
      var cv = curveFor(r.id, park, dt), e = cv ? baseAt(cv, Math.floor(hour) % 24) : null;
      if (e == null || e < 1) return;
      so += r.wait; se += e * (factor || 1); n++;
    });
    return n >= 4 && se > 0 ? { ratio: Math.round(so / se * 100) / 100, n: n } : null;
  }

  var api = {
    version: "2.0.0",
    setCurves: function (j) { _c = j && j.p ? j : null; return api; }, getCurves: function () { return _c; },
    dayType: dayType, curveFor: curveFor, has: has, dayFactor: dayFactor, predictDay: predictDay, liveCorrect: liveCorrect,
    bestTimes: bestTimes, trend: trend, confidence: confidence, usual: usual, snapshotRatio: snapshotRatio, band: band,
    util: { r5: r5, fmtHour: fmtHour }
  };
  root.MC = root.MC || {}; root.MC.rides = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);

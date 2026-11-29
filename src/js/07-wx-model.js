/* MC.wx — weather forecast model for Magic Companion v2 (hourly comfort, storm risk, daily outlook, headlines).
 * Pure functions only: no DOM, no fetch. Runs in the browser and in Node 20. Fetching lives in 09-weather-forecast.js.
 *
 * Sources (normalised to one hourly-row shape):
 *   NWS gridpoint raw data (api.weather.gov/gridpoints/MLB/20,61; public domain) — primary, 7+ days, has thunder chance
 *   Open-Meteo /v1/forecast — fallback only (free for non-commercial use)
 *   Climatology (data/climo.json: NCEI 1991-2020 normals + IEM ASOS 2012-2025 thunder by hour) — beyond the forecast
 * Comfort is the app's long-standing 0-10 score (comfort() below, unchanged) plus a storm-risk term for forecasts:
 * lightning pauses outdoor rides, so a thunder chance costs up to 3 points (reached at 60%).
 */
(function (root) {
  "use strict";
  var LAT = 28.3852, LON = -81.5639, TZ = "America/New_York", HOUR = 3600e3;
  var RAIN_CODES = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99];
  var _climo = null;
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function cToF(c) { return c == null ? null : c * 9 / 5 + 32; }
  function kmhToMph(k) { return k == null ? null : k / 1.609344; }
  function mmToIn(m) { return m == null ? null : m / 25.4; }
  function durHours(d) { var m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d || ""); return m ? (+m[1] || 0) * 24 + (+m[2] || 0) + (+m[3] || 0) / 60 : 1; }
  var fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" });
  function local(ms) {
    var p = {}; fmt.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    return { key: p.year + "-" + p.month + "-" + p.day, hour: +p.hour % 24, month: +p.month, wd: p.weekday };
  }
  function hh(h) { h = ((h % 24) + 24) % 24; return (h % 12 === 0 ? 12 : h % 12) + " " + (h < 12 ? "AM" : "PM"); }
  function span(a, b) { // "2–6 PM", "11 AM–1 PM"
    var A = hh(a), B = hh(b);
    return (A.slice(-2) === B.slice(-2) ? A.slice(0, -3) : A) + "–" + B;
  }

  /* ---------- comfort (the app's score; storm term only when a thunder chance is given) ---------- */
  function sunLevel(w) {
    if (typeof w.sw === "number") return clamp(w.sw / 600, 0, 1);          // 600 W/m² is a clear midday sun
    if (typeof w.cloud === "number" && typeof w.uv === "number") return w.uv <= 0 ? 0 : clamp((1 - w.cloud / 100) * Math.min(1, w.uv / 5), 0, 1);
    return null;
  }
  function comfort(w) {
    var T = typeof w.feels === "number" ? w.feels : w.temp, A = w.temp, parts = [];
    var heat = T > 78 ? clamp((T - 78) / 27, 0, 1) * 4.5 : 0, cold = T < 62 ? clamp((62 - T) / 32, 0, 1) * 8 : 0;
    parts.push({ label: cold > heat ? "cold" : "heat", pts: heat + cold });
    var hum = 0, hl = "humidity";
    if (A > 75) hum = clamp((w.rh - 45) / 50, 0, 1) * clamp(0.45 + (A - 75) / 25 * 0.55, 0.45, 1) * 4.5;
    else if (w.rh > 80) hum = clamp((w.rh - 80) / 20, 0, 1) * 0.5;
    else if (w.rh < 25) { hum = clamp((25 - w.rh) / 25, 0, 1); hl = "dry air"; }
    parts.push({ label: hl, pts: hum });
    var eff = Math.max(w.wind || 0, (w.gust || 0) * 0.6);
    parts.push({ label: "wind", pts: clamp((eff - 15) / 25, 0, 1) * 2.5 });
    var raining = w.rain > 0 || RAIN_CODES.indexOf(w.code) >= 0;
    var rainNow = raining ? clamp(1.2 + (w.rain || 0) * 20, 0, 3.5) : 0, chanceP = clamp((w.chance || 0) / 70, 0, 1) * 1.5;
    parts.push({ label: rainNow >= chanceP && raining ? "rain" : "chance of rain", pts: Math.max(rainNow, chanceP) });
    if (typeof w.thunderP === "number") parts.push({ label: "storm risk", pts: clamp(w.thunderP / 60, 0, 1) * 3 });
    var total = parts.reduce(function (a, p) { return a + p.pts; }, 0);
    var level = sunLevel(w), airT = w.temp;
    var sunPts = level === null || typeof airT !== "number" ? 0 : level * clamp((airT - 65) / 10, 0, 1) * (1 + clamp((airT - 78) / 20, 0, 1));
    if (sunPts > 0) parts.push({ label: "strong sun", pts: sunPts });
    return { score: clamp(Math.round((10 - total - sunPts) * 10) / 10, 1, 10), shade: clamp(Math.round((10 - total) * 10) / 10, 1, 10), sun: sunPts, parts: parts.filter(function (p) { return p.pts >= 0.3; }) };
  }
  function comfortLabel(n) { return n >= 8.5 ? "Ideal" : n >= 6.5 ? "Comfortable" : n >= 4.5 ? "Fair" : n >= 2.5 ? "Uncomfortable" : "Harsh"; }

  /* ---------- sun: elevation + clear-sky radiation (NWS has no radiation field) ---------- */
  function sunElevation(ms) {
    var jd = ms / 86400e3 + 2440587.5, n = jd - 2451545.0;
    var L = (280.46 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * Math.PI / 180;
    var lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * Math.PI / 180, eps = (23.439 - 4e-7 * n) * Math.PI / 180;
    var dec = Math.asin(Math.sin(eps) * Math.sin(lam)), ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
    var gmst = (18.697374558 + 24.06570982441908 * n) % 24, ha = ((gmst * 15 + LON) * Math.PI / 180) - ra, lat = LAT * Math.PI / 180;
    return Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha)) * 180 / Math.PI;
  }
  function estShortwave(ms, sky) {
    var el = sunElevation(ms + HOUR / 2);
    if (el <= 0) return 0;
    var cz = Math.sin(el * Math.PI / 180), clear = 1098 * cz * Math.exp(-0.057 / cz);
    return Math.round(clear * (typeof sky === "number" ? 1 - 0.75 * Math.pow(sky / 100, 3.4) : 1));
  }

  /* ---------- NWS gridpoint -> hourly rows ---------- */
  function expand(layer, mode) {
    var out = {};
    ((layer && layer.values) || []).forEach(function (v) {
      var a = String(v.validTime).split("/"), t0 = Date.parse(a[0]), n = Math.max(1, Math.round(durHours(a[1])));
      for (var i = 0; i < n; i++) out[t0 + i * HOUR] = mode === "split" && typeof v.value === "number" ? v.value / n : v.value;
    });
    return out;
  }
  function blocks(layer) {
    return ((layer && layer.values) || []).map(function (v) { var a = String(v.validTime).split("/"), t0 = Date.parse(a[0]); return { t0: t0, t1: t0 + durHours(a[1]) * HOUR, value: v.value }; });
  }
  function weatherText(w) {
    var x = (w || []).filter(function (e) { return e && e.weather; });
    return { thunder: x.some(function (e) { return /thunder/.test(e.weather); }), rain: x.some(function (e) { return /rain|shower|drizzle/.test(e.weather); }),
      likely: x.some(function (e) { return /likely|definite|numerous|widespread|occasional|periods/.test(e.coverage || ""); }) };
  }
  // Keeps only what the app uses, so the parsed forecast is small enough to cache (the raw answer is ~260 KB).
  function nwsToHourly(grid) {
    var p = grid && grid.properties; if (!p || !p.temperature) throw new Error("bad NWS grid");
    var T = expand(p.temperature), AT = expand(p.apparentTemperature), RH = expand(p.relativeHumidity), SKY = expand(p.skyCover),
      POP = expand(p.probabilityOfPrecipitation), TH = expand(p.probabilityOfThunder), WS = expand(p.windSpeed), WG = expand(p.windGust),
      QPF = expand(p.quantitativePrecipitation, "split"), WX = expand(p.weather);
    var hours = Object.keys(T).map(Number).sort(function (a, b) { return a - b; });
    var r1 = function (x) { return x == null ? null : Math.round(x * 10) / 10; };
    return {
      source: "NWS", updated: p.updateTime || null,
      popBlocks: blocks(p.probabilityOfPrecipitation).filter(function (b) { return b.t1 > hours[0]; }),
      thunderBlocks: blocks(p.probabilityOfThunder).filter(function (b) { return b.t1 > hours[0]; }),
      rows: hours.map(function (t) {
        var wx = weatherText(WX[t]);
        return { t: t, temp: r1(cToF(T[t])), feels: r1(cToF(AT[t] != null ? AT[t] : T[t])), rh: RH[t], sky: SKY[t], pop: POP[t] || 0,
          thunder: TH[t] != null ? TH[t] : null, wind: r1(kmhToMph(WS[t]) || 0), gust: r1(kmhToMph(WG[t]) || 0), qpf: Math.round((mmToIn(QPF[t]) || 0) * 1000) / 1000,
          wxT: wx.thunder ? 1 : 0, wxR: wx.rain ? (wx.likely ? 2 : 1) : 0 };
      })
    };
  }
  /* ---------- Open-Meteo -> hourly rows (fallback) ---------- */
  function omToHourly(j) {
    var h = j && j.hourly; if (!h || !h.time) throw new Error("bad Open-Meteo answer");
    var off = (j.utc_offset_seconds || 0) * 1000, g = function (k) { return h[k] || []; };
    var toMs = function (s) { return typeof s === "number" ? s * 1000 : Date.parse(s + ":00Z") - off; };
    return {
      source: "Open-Meteo", updated: null, rows: h.time.map(function (s, i) {
        var code = g("weather_code")[i];
        return { t: toMs(s), temp: g("temperature_2m")[i], feels: g("apparent_temperature")[i] != null ? g("apparent_temperature")[i] : g("temperature_2m")[i],
          rh: g("relative_humidity_2m")[i], sky: g("cloud_cover")[i], pop: g("precipitation_probability")[i] || 0,
          thunder: null, cape: g("cape")[i], wind: g("wind_speed_10m")[i] || 0, gust: g("wind_gusts_10m")[i] || 0, qpf: g("precipitation")[i] || 0,
          code: code, wxT: code >= 95 ? 1 : 0, wxR: RAIN_CODES.indexOf(code) >= 0 ? 2 : 0, uv: g("uv_index")[i], sw: g("shortwave_radiation")[i] };
      })
    };
  }

  /* ---------- climatology ---------- */
  function climoThunderHour(month, hour) { var S = _climo && _climo.storm && _climo.storm[month]; return S ? S.thunderHourPct[hour] : 5; }

  /* ---------- hourly rows -> comfort per hour ---------- */
  function scoreHours(fc) {
    var rows = (fc && fc.rows) || [];
    return rows.map(function (r) {
      var lt = local(r.t), sw = typeof r.sw === "number" ? r.sw : estShortwave(r.t, r.sky);
      // A 6-hour block chance is not the chance for each hour: spread it (1-(1-p)^(1/sqrt n)).
      var hourPop = r.pop || 0;
      if (fc.popBlocks) {
        var b = fc.popBlocks.filter(function (b) { return r.t >= b.t0 && r.t < b.t1; })[0];
        if (b && typeof b.value === "number") { var n = Math.max(1, (b.t1 - b.t0) / HOUR); hourPop = n > 1 ? 100 * (1 - Math.pow(1 - b.value / 100, 1 / Math.sqrt(n))) : b.value; }
      }
      // Thunder: NWS gives a chance per block. Shape it inside the block with the month's hour-of-day profile (Florida
      // storms cluster 2-7 PM), keeping the block's peak hour at the block value.
      var thunderP = null;
      if (fc.thunderBlocks && fc.thunderBlocks.length) {
        var tb = fc.thunderBlocks.filter(function (b) { return r.t >= b.t0 && r.t < b.t1; })[0];
        if (tb && typeof tb.value === "number") {
          var peak = 0; for (var t = tb.t0; t < tb.t1; t += HOUR) { var l = local(t); peak = Math.max(peak, climoThunderHour(l.month, l.hour) + 0.5); }
          thunderP = tb.value * (tb.t1 - tb.t0 > 6 * HOUR ? 1 : (climoThunderHour(lt.month, lt.hour) + 0.5) / peak);
        }
      } else if (typeof r.thunder === "number") thunderP = r.thunder;
      else if (typeof r.cape === "number") thunderP = (r.pop || 0) * clamp((r.cape - 300) / 1500, 0, 1);   // GFS-style proxy
      if (r.wxT && (thunderP || 0) < 20) thunderP = Math.max(thunderP || 0, 20);
      var w = { temp: r.temp, feels: r.feels, rh: r.rh != null ? r.rh : 60, wind: r.wind, gust: r.gust, rain: 0, code: null, chance: hourPop, sw: sw, thunderP: thunderP };
      var c = comfort(w);
      return { t: r.t, key: lt.key, hour: lt.hour, month: lt.month, wd: lt.wd, temp: r.temp, feels: r.feels, rh: r.rh, sky: r.sky, wind: r.wind, gust: r.gust,
        pop: r.pop, hourPop: Math.round(hourPop), thunderP: thunderP == null ? null : Math.round(thunderP), qpf: r.qpf, wxT: r.wxT, wxR: r.wxR, code: r.code,
        uv: r.uv, sw: sw, comfort: c.score, shade: c.shade, drags: c.parts.sort(function (a, b) { return b.pts - a.pts; }).slice(0, 2).map(function (p) { return p.label; }) };
    });
  }
  function iconFor(o) { // o: {thunder %, rain %, sky %, feels}
    if ((o.thunder || 0) >= 30) return "storm";
    if ((o.rain || 0) >= 50) return "rain";
    if ((o.rain || 0) >= 25) return "showers";
    if (o.sky != null && o.sky >= 75) return "cloud";
    if (o.sky != null && o.sky >= 35) return "partly";
    return o.night ? "clear-night" : "sun";
  }

  /* ---------- the park day of one date ---------- */
  // ph: {open, close} decimal hours for the date (default 9 AM-9 PM)
  function dayOutlook(hours, fc, key, ph) {
    var o = ph && ph.open != null ? Math.floor(ph.open) : 9, c = ph && ph.close != null ? Math.ceil(ph.close > ph.open ? ph.close : ph.close + 24) : 21;
    c = Math.min(c, 24);
    var hs = hours.filter(function (h) { return h.key === key && h.hour >= o && h.hour < c; });
    if (hs.length < Math.min(6, c - o)) return null;
    var avg = hs.reduce(function (a, h) { return a + h.comfort; }, 0) / hs.length;
    var feels = hs.map(function (h) { return h.feels; }), t0 = hs[0].t, t1 = hs[hs.length - 1].t + HOUR;
    var inDay = function (bl) { return (bl || []).filter(function (b) { return b.t1 > t0 && b.t0 < t1 && typeof b.value === "number"; }); };
    var pbs = inDay(fc && fc.popBlocks), tbs = inDay(fc && fc.thunderBlocks);
    var rain = pbs.length ? Math.max.apply(null, pbs.map(function (b) { return b.value; })) : Math.max.apply(null, hs.map(function (h) { return h.pop || 0; }));
    var thunder = tbs.length ? Math.max.apply(null, tbs.map(function (b) { return b.value; })) : Math.max.apply(null, hs.map(function (h) { return h.thunderP || 0; }));
    var stormHrs = hs.filter(function (h) { return (h.thunderP || 0) >= Math.max(15, thunder * 0.6); }).map(function (h) { return h.hour; });
    var rainHrs = hs.filter(function (h) { return (h.hourPop || 0) >= 25; }).map(function (h) { return h.hour; });
    var best = bestWindow(hs, 3);
    var rainPen = clamp((rain - 20) / 60, 0, 1) * 2.5, stormPen = clamp((thunder - 10) / 50, 0, 1) * 3;
    var score = clamp(Math.round((avg - rainPen - stormPen) * 10) / 10, 1, 10);
    var lo = Math.round(Math.min.apply(null, feels)), hi = Math.round(Math.max.apply(null, feels));
    var lines = [];
    if (thunder >= 20 && stormHrs.length) lines.push("Storms possible " + span(stormHrs[0], stormHrs[stormHrs.length - 1] + 1) + " (" + thunder + "%)");
    else if (rain >= 30 && rainHrs.length) lines.push((rain >= 55 ? "Showers likely " : "Chance of showers ") + span(rainHrs[0], rainHrs[rainHrs.length - 1] + 1) + " (" + rain + "%)");
    if (hi >= 103) lines.push("Dangerous heat (feels like " + hi + "°F)");
    else if (hi >= 92) lines.push("Hot (feels like " + hi + "°F)");
    else if (hi >= 86) lines.push("Warm (feels like " + hi + "°F)");
    else if (lo <= 55) lines.push("Cool (feels like " + lo + "°F) — bring a layer");
    if (!lines.length && rain >= 25) lines.push("Small chance of a shower (" + rain + "%)");
    var sky = hs.reduce(function (a, h) { return a + (h.sky || 0); }, 0) / hs.length;
    var di = _climo && _climo.daily ? _climo.daily.date.indexOf(key.slice(5)) : -1;
    return { date: key, wd: hs[0].wd, score: score, label: comfortLabel(score), comfortAvg: Math.round(avg * 10) / 10,
      rain: rain, thunder: thunder, feels: [lo, hi], tempHi: Math.round(Math.max.apply(null, hs.map(function (h) { return h.temp; }))),
      stormWindow: stormHrs.length && thunder >= 20 ? [stormHrs[0], stormHrs[stormHrs.length - 1] + 1] : null,
      rainWindow: rainHrs.length ? [rainHrs[0], rainHrs[rainHrs.length - 1] + 1] : null,
      best: best, headline: lines.join(" · ") || (score >= 6.5 ? "Pleasant" : "Fair"), icon: iconFor({ thunder: thunder, rain: rain, sky: sky }),
      normalHigh: di >= 0 ? _climo.daily.tmax[di] : null, source: fc ? fc.source : null, partial: hs.length < c - o };
  }
  function bestWindow(hs, n) {
    var best = null;
    for (var i = 0; i + n <= hs.length; i++) {
      var s = 0; for (var k = 0; k < n; k++) s += hs[i + k].comfort;
      s /= n; if (!best || s > best.score + 0.05) best = { from: hs[i].hour, to: hs[i + n - 1].hour + 1, score: Math.round(s * 10) / 10 };
    }
    if (best) best.text = span(best.from, best.to);
    return best;
  }
  // Every date the forecast covers. parkHours: {date: {open, close}}
  function outlook(hours, fc, parkHours, fromKey) {
    var keys = []; hours.forEach(function (h) { if (keys.indexOf(h.key) < 0 && (!fromKey || h.key >= fromKey)) keys.push(h.key); });
    return keys.map(function (k) { return dayOutlook(hours, fc, k, parkHours && parkHours[k]); }).filter(Boolean);
  }
  // Typical weather for a date beyond the forecast (climatology).
  function rhFrom(tF, tdF) { var c = (tF - 32) * 5 / 9, d = (tdF - 32) * 5 / 9, a = 17.625, b = 243.04; return Math.round(100 * Math.exp(a * d / (b + d) - a * c / (b + c))); }
  function climoDay(key, ph) {
    if (!_climo) return null;
    var m = +key.slice(5, 7), H = _climo.hourly[m], S = _climo.storm[m], o = ph && ph.open != null ? Math.floor(ph.open) : 9, c = ph && ph.close != null ? Math.min(23, Math.ceil(ph.close)) : 21, sc = [];
    for (var h = o; h < c; h++) sc.push(comfort({ temp: H.t[h], feels: H.hi[h], rh: rhFrom(H.t[h], H.td[h]), wind: 7, gust: 12, rain: 0, code: null, chance: S.thunderHourPct[h] * 1.4, sw: null, thunderP: S.thunderHourPct[h] }).score);
    var avg = sc.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, sc.length), stormPen = clamp((S.thunderDayPct - 10) / 50, 0, 1) * 3;
    var score = clamp(Math.round((avg - stormPen) * 10) / 10, 1, 10), di = _climo.daily.date.indexOf(key.slice(5));
    var mx = Math.max.apply(null, S.thunderHourPct), peak = S.thunderHourPct.map(function (p, h) { return [h, p]; }).filter(function (x) { return x[1] >= 0.6 * mx; }).map(function (x) { return x[0]; });
    return { date: key, climo: true, score: score, label: comfortLabel(score), thunderDayPct: S.thunderDayPct, rainDayPct: S.rainDayPct,
      normalHigh: di >= 0 ? _climo.daily.tmax[di] : null, normalLow: di >= 0 ? _climo.daily.tmin[di] : null, peakFeels: Math.round(Math.max.apply(null, H.hi.slice(o, c))),
      stormHours: S.thunderDayPct >= 20 && peak.length ? [peak[0], peak[peak.length - 1] + 1] : null,
      headline: (S.thunderDayPct >= 40 ? "Afternoon storms are common this time of year (" + Math.round(S.thunderDayPct) + "% of days)" : S.rainDayPct >= 35 ? "Showers on about " + Math.round(S.rainDayPct) + "% of days" : "Usually dry") + (di >= 0 ? " · normal high " + Math.round(_climo.daily.tmax[di]) + "°F" : ""),
      icon: S.thunderDayPct >= 40 ? "storm" : S.rainDayPct >= 35 ? "showers" : "partly" };
  }

  /* ---------- the rest of a park day (for Should I go? and Best park) ---------- */
  // -> {rain, thunder (0-1), feelsMax, clearsAt, startsAt, stormNow} over [fromHour, toHour) of date key
  function restOfDay(hours, key, fromHour, toHour) {
    var to = Math.min(24, toHour == null ? 21 : toHour), from = fromHour == null ? 9 : fromHour;
    var hs = hours.filter(function (h) { return h.key === key && h.hour + 1 > from && h.hour < to; });
    if (!hs.length) return null;
    var rain = Math.max.apply(null, hs.map(function (h) { return h.hourPop || 0; })) / 100;
    var thunder = Math.max.apply(null, hs.map(function (h) { return h.thunderP || 0; })) / 100;
    var feelsMax = Math.max.apply(null, hs.map(function (h) { return h.feels; }));
    var bad = function (h) { return (h.thunderP || 0) >= 30 || (h.hourPop || 0) >= 60; };
    var firstBad = hs.filter(bad)[0], lastBad = hs.filter(bad).slice(-1)[0];
    return { rain: Math.round(rain * 100) / 100, thunder: Math.round(thunder * 100) / 100, feelsMax: Math.round(feelsMax),
      startsAt: firstBad ? firstBad.hour : null, clearsAt: lastBad && lastBad.hour + 1 < to ? lastBad.hour + 1 : null, stormNow: !!(firstBad && firstBad.hour <= from) };
  }
  // Crowd-model weather input for a date: {rain, thunder (0-1), feelsMax}
  function dayInput(day) { return day && !day.climo ? { rain: day.rain / 100, thunder: day.thunder / 100, feelsMax: day.feels[1] } : null; }

  // The next n hours from nowMs, for the hourly strip.
  function nextHours(hours, nowMs, n) {
    var t0 = Math.floor(nowMs / HOUR) * HOUR;
    return hours.filter(function (h) { return h.t >= t0; }).slice(0, n || 12).map(function (h) {
      var el = sunElevation(h.t + HOUR / 2);
      return { t: h.t, hour: h.hour, label: hh(h.hour), temp: Math.round(h.temp), feels: Math.round(h.feels), rain: h.hourPop, thunder: h.thunderP || 0, comfort: h.comfort,
        icon: iconFor({ thunder: h.thunderP, rain: h.hourPop * 1.6, sky: h.sky, night: el <= 0 }) };
    });
  }
  // One-line headline for the next ~12 hours.
  function headline(hours, nowMs, alerts) {
    if (alerts && alerts.length) return alerts[0].event + (alerts[0].endsText ? " until " + alerts[0].endsText : "");
    var nx = nextHours(hours, nowMs, 12); if (!nx.length) return "";
    var storm = nx.filter(function (h) { return h.thunder >= 25; }), wet = nx.filter(function (h) { return h.rain >= 30; });
    var hot = Math.max.apply(null, nx.map(function (h) { return h.feels; })), cool = Math.min.apply(null, nx.map(function (h) { return h.feels; }));
    var parts = [];
    if (storm.length) parts.push("Storms possible " + span(storm[0].hour, storm[storm.length - 1].hour + 1) + " (up to " + Math.max.apply(null, storm.map(function (h) { return h.thunder; })) + "%)");
    else if (wet.length) parts.push((Math.max.apply(null, wet.map(function (h) { return h.rain; })) >= 55 ? "Rain likely " : "Showers possible ") + span(wet[0].hour, wet[wet.length - 1].hour + 1));
    else parts.push("Dry for the next 12 hours");
    if (hot >= 95) parts.push("feels like " + hot + "°F at the hottest");
    else if (cool <= 55) parts.push("down to " + cool + "°F — bring a layer");
    return parts.join(", ");
  }
  // Current conditions in the shape the app's weather tile has always used.
  function current(hours, nowMs) {
    var t0 = Math.floor(nowMs / HOUR) * HOUR, h = hours.filter(function (x) { return x.t === t0; })[0] || hours.filter(function (x) { return x.t > t0 - 3 * HOUR && x.t <= nowMs + HOUR; })[0];
    if (!h) return null;
    var code = h.code != null ? h.code : (h.thunderP || 0) >= 60 && h.hourPop >= 50 ? 95 : h.wxR === 2 && h.hourPop >= 60 ? 61 : h.sky == null ? 1 : h.sky >= 88 ? 3 : h.sky >= 50 ? 2 : h.sky >= 20 ? 1 : 0;
    return { temp: h.temp, feels: h.feels, rh: h.rh != null ? h.rh : 60, rain: 0, code: code, wind: h.wind || 0, gust: h.gust || 0, chance: h.hourPop || 0, sw: h.sw, uv: h.uv != null ? h.uv : undefined, cloud: h.sky, thunderP: h.thunderP, forecastHour: true };
  }

  var api = {
    version: "2.0.0", LAT: LAT, LON: LON, RAIN_CODES: RAIN_CODES,
    setClimo: function (c) { _climo = c; return api; },
    comfort: comfort, comfortLabel: comfortLabel, sunLevel: sunLevel, sunElevation: sunElevation, estShortwave: estShortwave,
    nwsToHourly: nwsToHourly, omToHourly: omToHourly, scoreHours: scoreHours, dayOutlook: dayOutlook, outlook: outlook, bestWindow: bestWindow,
    climoDay: climoDay, restOfDay: restOfDay, dayInput: dayInput, nextHours: nextHours, headline: headline, current: current, iconFor: iconFor,
    util: { local: local, hh: hh, span: span }
  };
  root.MC = root.MC || {}; root.MC.wx = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);

/* MC.crowd — crowd model for Magic Companion v2 (Crowd Calendar, Best park today, Should I go?).
 * Pure functions only: no DOM, no fetch. Runs in the browser and in Node 20 (pipeline/backtest).
 *
 * Crowd VALUE (the unit everything is measured in):
 *   ThemeParks.wiki-style "mean over the park's attractions of inParkHours.standby.mean", in minutes.
 *   The nightly pipeline measures exactly this from /v1/entity/{park}/history/daily, so every forecast
 *   can be scored and recalibrated.
 * Crowd LEVEL 1-10: position of a value inside THIS park's own distribution of daily values
 *   (priors.levels[park].cuts = 9 decile cut points in minutes). Parks are compared in minutes, not levels.
 *
 * Model: log(value) = log(base[park]) + sum_f coef[park][f] * x_f   (+ calibration multiplier)
 *   coef = shipped judgement/TPW-derived priors (crowd_priors.json), or a prior-centred ridge refit
 *   learned at build time (tools/pipeline/fit_crowd.mjs -> priors.fitted) on Queue-Times crowd-calendar history mapped
 *   onto this scale (see tools/pipeline/CROWD_MODEL.md for the mapping and the backtest).
 * History features (only when the pipeline supplies them; the browser never sees Queue-Times data):
 *   ly   = z-score of the holiday-aligned "same weekday last year" day (lyDate()), re-ranked against its own year
 *   lyw  = mean z of last year's same-weekday days around it (+-2 weeks, same party status), ly2w = the same 2 years back
 * Ensemble: inputs.qtForecast = {z, w} blends Queue-Times' own forecast (re-ranked the same way) into the log value
 *   with weight w (0 until the nightly scorecard has measured that the blend helps).
 */
(function (root) {
  "use strict";
  var PARKS = ["mk", "ep", "hs", "ak"];
  var PARK_NAME = { mk: "Magic Kingdom", ep: "EPCOT", hs: "Hollywood Studios", ak: "Animal Kingdom" };
  var DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var DOW3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var _priors = null;

  /* ---------------- small utils ---------------- */
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function dnum(s) { return Math.floor(Date.parse(String(s).slice(0, 10) + "T12:00:00Z") / 864e5); }
  function dstr(n) { return new Date(n * 864e5).toISOString().slice(0, 10); }
  function dowOf(s) { return (dnum(s) + 4) % 7; } // 1970-01-01 was a Thursday
  function ymd(y, m, d) { return dnum(y + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d); }
  function nthDow(y, m, dow, n) { // n>=1, or -1 = last
    if (n > 0) { var f = ymd(y, m, 1); return f + ((dow - (f + 4) % 7 + 7) % 7) + 7 * (n - 1); }
    var last = (m === 12) ? ymd(y, 12, 31) : ymd(y, m + 1, 1) - 1;
    return last - (((last + 4) % 7 - dow + 7) % 7);
  }
  function easter(y) { // Anonymous Gregorian algorithm
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
      g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
      l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return ymd(y, mo, da);
  }
  // Holiday-aligned "same day last year" (years back): moving holidays keep their offset from the holiday, the
  // Christmas-New Year fortnight and July 4th keep the calendar date, every other day keeps the weekday (-364 days).
  function lyDate(ds, years) {
    years = years || 1;
    var n = dnum(ds), y = +ds.slice(0, 4), m = +ds.slice(5, 7), d = +ds.slice(8, 10), y0 = y - years;
    if ((m === 12 && d >= 18) || (m === 1 && d <= 4)) return dstr(ymd(y0, m, d));
    if (m === 7 && d >= 1 && d <= 7) return dstr(ymd(y0, 7, d));
    var anchors = [function (Y) { return nthDow(Y, 11, 4, 4); }, easter, function (Y) { return nthDow(Y, 1, 1, 3); },
      function (Y) { return nthDow(Y, 2, 1, 3); }, function (Y) { return nthDow(Y, 5, 1, -1); }, function (Y) { return nthDow(Y, 9, 1, 1); },
      function (Y) { return nthDow(Y, 3, 1, 3); }];
    var lim = [7, 10, 3, 6, 3, 3, 7];
    for (var i = 0; i < anchors.length; i++) { var a = anchors[i](y); if (Math.abs(n - a) <= lim[i]) return dstr(anchors[i](y0) + (n - a)); }
    return dstr(n - 364 * years);
  }
  function hhmm(t) { // "HH:MM" or ISO "YYYY-MM-DDTHH:MM:SS-05:00" (local wall time) -> decimal hour
    if (t == null) return null;
    var s = String(t), m = s.match(/T(\d\d):(\d\d)/) || s.match(/^(\d\d?):(\d\d)/);
    return m ? +m[1] + (+m[2]) / 60 : null;
  }
  function fmtHour(h) {
    if (h == null) return "";
    h = ((h % 24) + 24) % 24; var H = Math.floor(h), M = Math.round((h - H) * 60);
    if (M === 60) { H = (H + 1) % 24; M = 0; }
    var ap = H < 12 ? "AM" : "PM", h12 = H % 12 === 0 ? 12 : H % 12;
    return h12 + (M ? ":" + (M < 10 ? "0" : "") + M : "") + " " + ap;
  }
  function normCdf(z) { // Abramowitz-Stegun 7.1.26
    var t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
  }
  function normInv(p) { // Acklam
    p = clamp(p, 1e-6, 1 - 1e-6);
    var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239],
      b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572],
      c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
      d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416], q, r;
    if (p < 0.02425) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - 0.02425) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  function median(a) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }); var n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  function quantile(sorted, q) { if (!sorted.length) return null; var i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); }
  // experiment switches for the pipeline backtest (Node only; always off in the browser)
  function ENV(k) { return typeof process !== "undefined" && process.env && !!process.env[k]; }
  function P(priors) { var p = priors || _priors; if (!p) throw new Error("MC.crowd: priors not loaded (call MC.crowd.setPriors(json))"); return p; }

  /* ---------------- calendar: rule-based (any year) ---------------- */
  // Returns [{key, label}] for date string. Labels are user-facing. Effects live in priors.effects.tags[key].
  function ruleTags(ds) {
    var n = dnum(ds), y = +ds.slice(0, 4), out = [];
    function add(key, label) { out.push({ key: key, label: label }); }
    function inR(a, b) { return n >= a && n <= b; }
    var dw = (n + 4) % 7;
    // Thanksgiving (4th Thursday of Nov)
    var tg = nthDow(y, 11, 4, 4);
    if (inR(tg - 5, tg - 2)) add("thanksBefore", "Thanksgiving week (" + DOW[dw] + " before the holiday)");
    else if (inR(tg - 1, tg + 1)) add("thanksHoliday", n === tg ? "Thanksgiving Day" : n === tg + 1 ? "Black Friday" : "Day before Thanksgiving");
    else if (inR(tg + 2, tg + 3)) add("thanksAfter", DOW[dw] + " after Thanksgiving");
    // Christmas / New Year
    if (inR(ymd(y, 12, 1), ymd(y, 12, 14))) add("earlyDecLull", "Early-December lull");
    if (inR(ymd(y, 12, 15), ymd(y, 12, 19))) add("midDec", "Mid-December build-up");
    if (inR(ymd(y, 12, 20), ymd(y, 12, 23))) add("preXmas", "Christmas break begins");
    if (inR(ymd(y, 12, 24), ymd(y, 12, 25))) add("xmasDays", n === ymd(y, 12, 25) ? "Christmas Day" : "Christmas Eve");
    if (inR(ymd(y, 12, 26), ymd(y, 12, 31))) add("xmasPeak", "Week between Christmas and New Year's");
    if (n === ymd(y, 12, 31) && ENV("USE_NYE")) add("nye", "New Year's Eve");
    if (inR(ymd(y, 1, 1), ymd(y, 1, 4))) add("nyTail", n === ymd(y, 1, 1) ? "New Year's Day" : "End of winter break");
    // January
    var mar = nthDow(y, 1, 0, 2); // WDW Marathon weekend: Wed-Sun ending 2nd Sunday of January
    if (inR(mar - 4, mar)) add("marathon", "runDisney Marathon Weekend");
    else if (inR(ymd(y, 1, 5), ymd(y, 1, 14))) add("midJanLull", "Mid-January lull");
    var mlk = nthDow(y, 1, 1, 3);
    if (inR(mlk - 2, mlk)) add("mlk", "MLK Day weekend");
    // Cheer nationals (UCA NHSCC): Thu-Sun of the weekend containing the 1st Sunday of Feb, and the weekend before
    var ch = nthDow(y, 2, 0, 1);
    if (inR(ch - 3, ch) || inR(ch - 10, ch - 7)) add("cheer", "Cheerleading nationals at ESPN Wide World of Sports");
    var pres = nthDow(y, 2, 1, 3);
    if (inR(pres - 2, pres + 6)) add("presidents", "Presidents' Day week (many Northeast schools off)");
    var ph = nthDow(y, 2, 0, -1);
    if (inR(ph - 3, ph)) add("princess", "runDisney Princess Half Marathon weekend");
    // Spring
    var e = easter(y), sb1 = nthDow(y, 3, 1, 3);
    if (inR(sb1 - 2, sb1 + 6)) add("springFL", "Central Florida spring break");
    else if (inR(sb1 + 7, sb1 + 13)) add("springFL2", "South Florida & Tampa spring breaks");
    if (inR(e - 7, e + 1)) add("easter", n === e ? "Easter Sunday" : "Easter week");
    if (inR(ymd(y, 3, 1), e + 14) && !inR(sb1 - 2, sb1 + 13) && !inR(e - 7, e + 1)) add("springSeason", "Spring-break season (schools around the US)");
    if (inR(e + 15, ymd(y, 5, 20))) add("lateSpringLull", "Late-spring lull");
    var mem = nthDow(y, 5, 1, -1);
    if (inR(mem - 2, mem)) add("memorial", "Memorial Day weekend");
    // Summer (Florida schools out ~ last week of May to ~Aug 9)
    if (inR(mem + 1, ymd(y, 8, 9)) && !inR(ymd(y, 7, 3), ymd(y, 7, 5))) add("summer", "Summer vacation season");
    if (inR(ymd(y, 7, 3), ymd(y, 7, 5))) add("july4", "Independence Day");
    var lab = nthDow(y, 9, 1, 1);
    if (inR(lab - 2, lab)) add("labor", "Labor Day weekend");
    else if (inR(ymd(y, 8, 10), ymd(y, 9, 30))) add("backToSchool", "Back-to-school lull");
    var col = nthDow(y, 10, 1, 2);
    if (inR(col - 2, col)) add("columbus", "Columbus Day weekend / fall breaks");
    var nj = nthDow(y, 11, 4, 1);
    if (inR(nj, nj + 3)) add("jersey", "\"Jersey Week\" (NJ schools off)");
    if (n === ymd(y, 11, 11) && dw > 0 && dw < 6) add("veterans", "Veterans Day");
    return out;
  }

  /* ---------------- calendar: explicit events (events-2026-2027.json) ---------------- */
  var FL_DISTRICTS = /orange|ocps|osceola|seminole|polk|lake county|hillsborough|broward|miami-dade/i;
  function eventInfo(ds, park, events) {
    var out = { flOut: 0, otherOut: 0, flNames: [], party: false, partyName: null, festival: null, extra: [], notes: [] };
    if (!events || !events.length) return out;
    var P_ = park.toUpperCase();
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ds < ev.start || ds > ev.end) continue;
      var parks = ev.parks || ["ALL"];
      if (parks.indexOf("ALL") < 0 && parks.indexOf(P_) < 0) continue;
      if (ev.type === "school_break") {
        var md = ds.slice(5);
        if (md >= "12-18" || md <= "01-05") continue; // winter break is in the rule tags
        if (FL_DISTRICTS.test(ev.name)) { out.flOut++; out.flNames.push(ev.name.split(":")[0]); } else out.otherOut++;
      } else if (ev.type === "party_night") { out.party = true; out.partyName = ev.name; }
      else if (ev.type === "festival") out.festival = ev.name;
      else if (ev.type === "merch_release") out.notes.push(ev.note || ev.name);   // heads-up only: no effect on the level (merch lines aren't in ride waits)
      else if (ev.type === "sports_event" || ev.type === "rundisney") out.extra.push(ev.name);
    }
    return out;
  }

  /* ---------------- schedule ---------------- */
  // sched: {open, close: ISO or "HH:MM"; events: [{type, description, start, end}]; llMulti, llMedian10}
  function scheduleInfo(park, sched, priors) {
    var p = P(priors), typ = (p.parks[park] || {}).typicalHours || 12;
    var r = { known: false, open: null, close: null, len: null, party: false, partyStart: null, afterHours: false, extEvening: false, earlyEntry: false, earlyClose: false };
    if (!sched || sched.open == null) return r;
    r.known = true; r.open = hhmm(sched.open); r.close = hhmm(sched.close);
    if (r.close <= r.open) r.close += 24;
    r.len = r.close - r.open;
    (sched.events || []).forEach(function (e) {
      var d = String(e.description || e.name || ""), s = hhmm(e.start);
      if (/early entry/i.test(d)) r.earlyEntry = true;
      else if (/extended evening/i.test(d)) r.extEvening = true;
      else if (/special ticketed|party|after hours|jollywood/i.test(d)) {
        if (s != null && s < 6) s += 24;
        if (r.close <= 20.5 && s != null && s >= r.close - 1.01) { r.party = true; r.partyStart = s; }
        else r.afterHours = true;
      }
    });
    if (!r.party && r.len <= typ - 2.5) r.earlyClose = true;
    return r;
  }

  /* ---------------- features ---------------- */
  // inputs: {schedule, events, ll:{multi, median10}, weather:{rain, thunder, feelsMax}, lastYear:{value, typical}}
  function features(park, ds, inputs, priors) {
    var p = P(priors); inputs = inputs || {};
    var x = {}, meta = { tags: [], sched: null, ev: null };
    var dw = dowOf(ds); x["dow" + dw] = 1;
    var sc = scheduleInfo(park, inputs.schedule, p); meta.sched = sc;
    var ev = eventInfo(ds, park, inputs.events); meta.ev = ev;
    var typ = (p.parks[park] || {}).typicalHours || 12;
    if (!sc.known && ev.party) sc.party = true; // beyond the published schedule, fall back to the events file
    if (sc.party) x.party = 1;
    else if (sc.known) x.hours = clamp(sc.len - typ, -5, 4);
    // EPCOT festivals (Food & Wine, Holidays, Arts, Flower & Garden): weekends during a festival run busier (locals and day-trippers come for the booths and concerts)
    if (ev.festival && (dw === 6 || dw === 0)) x.festWknd = 1; else if (ev.festival && dw === 5) x.festWknd = 0.75;
    if (ev.festival) x.festDay = 1;   // any festival day at EPCOT (weekdays too; festWknd adds the weekend extra)
    if (sc.afterHours) x.afterHours = 1;
    if (sc.extEvening) x.extEve = 1;
    if (inputs.ll && inputs.ll.multi && inputs.ll.median10) x.llRel = clamp(Math.log(inputs.ll.multi / inputs.ll.median10), -0.35, 0.35);
    var w = inputs.weather;
    if (w) {
      if (w.rain != null) x.rain = clamp((w.rain - 0.3) / 0.5, 0, 1);
      if (w.thunder != null) x.thunder = clamp((w.thunder - 0.2) / 0.5, 0, 1);
      if (w.feelsMax != null) x.heat = clamp((w.feelsMax - 95) / 10, 0, 1);
      // all-day soaker: forecast rainfall amount (mm) beyond what "chance of rain" says (Dec 24 2026: 17 mm, every park L1-3)
      if (w.mm != null && ENV("USE_HEAVY")) x.rainHeavy = clamp((w.mm - 5) / 15, 0, 1);
    }
    var tags = ruleTags(ds); meta.tags = tags;
    tags.forEach(function (t) { x["tag_" + t.key] = 1; });
    var covered = tags.some(function (t) { return /spring|easter|presidents|thanks|xmas|nyTail|preXmas/.test(t.key); });
    // Weighted share of likely visitors whose school is on break (data/schools/school_share.json); replaces the old event-count proxy where known
    var sh = inputs.school;
    if (sh && sh.fl != null) {
      x.schoolFL = clamp(sh.fl, 0, 1);
      if (sh.oth != null && sh.cov >= 0.15) x.schoolOth = clamp(sh.oth, 0, 1);
      if (sh.all != null && (dw === 0 || dw === 6)) x.wkndSchool = clamp(sh.all, 0, 1);   // weekend x schools out: weekends and weekdays differ less when kids are off
      if (sh.adj != null) x.schoolAdj = clamp(sh.adj, 0, 1);   // in session, but next/previous weekday is a short break (people extend long weekends)
      if (sh.one != null) x.schoolOne = clamp(sh.one, 0, 1);   // isolated single weekday off (long weekends, local one-off days)
    } else if (!covered && (ev.flOut || ev.otherOut)) x.school = clamp(ev.flOut / 8 + ev.otherOut / 16, 0, 1);
    // Annual Pass block-outs (data/ap_blockouts.json): Sorcerer/Pirate/Pixie Dust blocked = fewer passholders in the park; surge right after
    var ap = inputs.ap;
    if (ap) {
      if (ap.blk != null) x.apBlk = clamp(ap.blk / 3, 0, 1);       // share of the three blockable tiers blocked today
      if (ap.all) x.apAll = 1;                                      // every tier but the top one blocked
      if (ap.post) x.apPost = 1;                                    // 1-3 days after a heavy block ends (the unblocked surge)
    }
    if (inputs.hotel && inputs.hotel.rel != null) x.hotelRel = clamp(inputs.hotel.rel, -0.4, 0.5);   // resort room price vs nearby nights (data/hotels/rates.csv)
    if (inputs.intl != null) x.intl = clamp(inputs.intl, 0, 1);   // share of overseas/Canadian visitors likely on school holiday (data/intl_breaks.json)
    if (inputs.tsa && inputs.tsa.z != null) x.tsa = clamp(inputs.tsa.z, -3, 3);   // MCO checkpoint volume on the aligned days of past years, 3 days later (data/tsa_mco.json)
    var ly = inputs.lastYear;
    if (ly) {
      if (ly.z != null) x.ly = clamp(ly.z, -2.5, 2.5);
      else if (ly.value > 0 && ly.typical > 0) x.ly = clamp(Math.log(ly.value / ly.typical), -1.2, 1.2);
      if (ly.zw != null) x.lyw = clamp(ly.zw, -2.5, 2.5);
      if (ly.z2w != null) x.ly2w = clamp(ly.z2w, -2.5, 2.5);
      for (var lk in { ly: 1, lyw: 1, ly2w: 1 }) if (x[lk] === 0) x[lk] = 1e-9; // keep a present-but-average feature visible to fit()
    }
    return { x: x, meta: meta };
  }

  function coefsFor(park, p) {
    var fit = p.fitted && p.fitted[park];
    if (fit && fit.coef) return { b: fit.b, coef: fit.coef, source: "fitted" };
    var c = {}, e = p.effects, k;
    for (k in e.global) c[k] = e.global[k];
    var pp = (e.park && e.park[park]) || {};
    for (k in pp) c[k] = pp[k];
    for (k in e.tags) c["tag_" + k] = (pp["tag_" + k] != null ? pp["tag_" + k] : e.tags[k]);
    return { b: Math.log(p.parks[park].base), coef: c, source: "prior" };
  }

  function dayType(park, ds, fx) {
    var x = fx.x;
    if (x.party) return "party";
    for (var k in x) if (k.indexOf("tag_") === 0 && /thanksBefore|xmas|preXmas|nyTail|presidents|springFL|easter|mlk|july4|columbus|memorial|labor/.test(k)) return "peak";
    var dw = dowOf(ds);
    return (dw === 0 || dw === 6) ? "weekend" : "weekday";
  }

  /* ---------------- levels ---------------- */
  // opts.observed: rank an OBSERVED day value against the park's observed-day distribution (obsCuts); by default a
  // FORECAST is ranked against the distribution of the model's own forecasts (cuts), which is what the backtest chose.
  // Minimum spread of the 1-10 scale: the 9 cut points must span at least MIN_LEVEL_SPAN in log minutes (~7% of wait per level).
  // EPCOT's day-to-day waits vary so little that its raw deciles are ~1 minute apart, which made a 3-minute miss look like
  // 3 levels; narrow scales are stretched around their middle cut (Dec 2026). Wide scales (MK, AK) are unchanged.
  var MIN_LEVEL_SPAN = 0.56;
  function widenCuts(c) {
    if (!c || c.length !== 9 || !(c[0] > 0)) return c;
    var m = Math.log(c[4]), span = Math.log(c[8] / c[0]), f = span > 0 ? Math.max(1, MIN_LEVEL_SPAN / span) : 1;
    return f === 1 ? c : c.map(function (x) { return Math.round(Math.exp(m + (Math.log(x) - m) * f) * 10) / 10; });
  }
  function levelFor(park, value, priors, opts) {
    var p = P(priors), L = p.levels[park], cuts = widenCuts((opts && opts.observed && L.obsCuts) ? L.obsCuts : L.cuts), lvl = 1;
    for (var i = 0; i < cuts.length; i++) if (value > cuts[i]) lvl = i + 2;
    // percentile (0-1) by linear interpolation between cut points (p10..p90)
    var pct;
    if (value <= cuts[0]) pct = 0.1 * value / cuts[0];
    else if (value >= cuts[8]) pct = Math.min(0.999, 0.9 + 0.1 * (value - cuts[8]) / Math.max(1, cuts[8] - cuts[7]) * 0.5);
    else { for (i = 0; i < 8; i++) if (value <= cuts[i + 1]) { pct = 0.1 * (i + 1) + 0.1 * (value - cuts[i]) / (cuts[i + 1] - cuts[i]); break; } }
    return { level: lvl, pct: clamp(pct, 0, 0.999), word: levelWord(lvl), band: lvl <= 3 ? "low" : lvl <= 7 ? "med" : "high" };
  }
  function levelWord(l) { return l <= 2 ? "Very quiet" : l <= 4 ? "Quiet" : l <= 6 ? "Moderate" : l <= 8 ? "Busy" : "Very busy"; }

  /* ---------------- reasons ---------------- */
  function reasonText(park, key, fx, ds, inputs) {
    var sc = fx.meta.sched, ev = fx.meta.ev, w = (inputs && inputs.weather) || {};
    if (key === "party") return "Party night: " + PARK_NAME[park] + " closes " + fmtHour(sc.close) + " for day guests";
    if (key === "hours") return (fx.x.hours > 0 ? "Long hours (" : "Short hours (") + fmtHour(sc.open) + "–" + fmtHour(sc.close) + ")" + (sc.earlyClose ? " — early close" : "");
    if (key === "festDay") return "Festival running at EPCOT (" + (ev.festival || "festival") + ")";
    if (key === "festWknd") return "Festival weekend at EPCOT (" + (ev.festival || "festival") + ")";
    if (key === "extEve") return "Extended Evening for resort guests";
    if (key === "afterHours") return "After Hours event tonight";
    if (key === "llRel") return "Lightning Lane price " + (fx.x.llRel > 0 ? "higher" : "lower") + " than nearby days";
    if (key === "rain") return "Rain likely (" + Math.round(w.rain * 100) + "%) — tends to thin crowds";
    if (key === "thunder") return "Afternoon storms likely (" + Math.round(w.thunder * 100) + "%)";
    if (key === "heat") return "Very hot (feels like " + Math.round(w.feelsMax) + "°F)";
    if (key === "school") return (ev.flOut ? ev.flOut + " of 8 Florida school districts off" : "Out-of-state schools on break") + (ev.otherOut && ev.flOut ? " (+" + ev.otherOut + " other districts)" : "");
    if (key === "ly" || key === "lyw" || key === "ly2w") return (key === "ly2w" ? "The same weeks two years ago were " : key === "lyw" ? "The same weeks last year were " : "The same day last year was ") + (fx.c > 0 ? "busier" : "quieter") + " than usual";
    if (key === "qt") return "Queue-Times.com forecast: " + (fx.c > 0 ? "busier" : "quieter") + " than our own model alone";
    if (key.indexOf("dow") === 0) return DOW[+key.slice(3)] + (fx.c > 0 ? "s run busier here" : "s run quieter here");
    if (key.indexOf("tag_") === 0) { var t = fx.meta.tags.filter(function (t) { return "tag_" + t.key === key; })[0]; return t ? t.label : key; }
    return key;
  }

  /* ---------------- dayForecast ---------------- */
  // horizonDays: 0 = today. inputs: see features(). Returns forecast object (see CROWD_SPEC.md).
  function dayForecast(park, ds, inputs, priors) {
    var p = P(priors); inputs = inputs || {};
    var fx = features(park, ds, inputs, p), cf = coefsFor(park, p), lv = cf.b, contrib = [], bk = inputs.baked;
    // inputs.baked = a nightly-pipeline forecast (data/forecast.json): {lv: log value incl. the weather it was issued with (wx = those weather feature values), src, r: reasons}.
    // It already holds the history features and the Queue-Times blend; only the weather is added here.
    if (bk && bk.lv != null) {
      lv = bk.lv; cf = { b: lv, coef: cf.coef, source: bk.src || cf.source };
      (bk.r || []).forEach(function (r) { contrib.push({ key: r[0], effect: Math.log(1 + r[2] / 100), text: r[1] }); });
    }
    for (var k in fx.x) {
      var isWx = k === "rain" || k === "thunder" || k === "heat";
      if (bk && bk.lv != null && !isWx) continue;
      // a baked forecast already includes the weather it was issued with (bk.wx, in feature units); this page's newer weather replaces it
      var xv = fx.x[k]; if (bk && bk.lv != null && bk.wx && isWx) xv -= bk.wx[k] || 0;
      var c = cf.coef[k]; if (c == null || !xv) continue;
      var v = c * xv; lv += v;
      if (Math.abs(v) >= 0.025) contrib.push({ key: k, effect: v });
    }
    var dt = dayType(park, ds, fx), cal = 1, calN = 0, C0 = p.calibration || {};
    // calibration learned nightly against the model that issued the forecasts (C0.source; older files: prior only)
    if ((C0.source || "prior") === cf.source && C0[park] && C0[park][dt]) { cal = C0[park][dt].mult || 1; calN = C0[park][dt].n || 0; }
    var qf = inputs.qtForecast, qw = bk && bk.q || 0, lvOwn = bk && bk.lo != null ? bk.lo : lv;
    if (!bk && qf && qf.z != null && qf.w > 0) {
      var L0 = p.levels[park] || {}, qlv = Math.log(L0.median || p.parks[park].base) + p.parks[park].sigma * clamp(qf.z, -2.5, 2.5);
      qw = clamp(qf.w, 0, 1); lv = (1 - qw) * lv + qw * qlv;
      if (Math.abs(lv - lvOwn) >= 0.025) contrib.push({ key: "qt", effect: lv - lvOwn });
    }
    var value = Math.exp(lv) * cal;
    var h = inputs.horizonDays != null ? inputs.horizonDays : (inputs.today ? dnum(ds) - dnum(inputs.today) : 1);
    var accKey = bk && bk.acc ? bk.acc : cf.source === "fitted" && !(fx.x.ly || fx.x.lyw || fx.x.ly2w) && p.accuracy && p.accuracy.fittedNoHist ? "fittedNoHist" : cf.source;
    var acc = accuracyFor(h, p, accKey), sig = p.parks[park].sigma;
    var spread = Math.exp(1.2816 * acc.sdz * sig);
    contrib.sort(function (a, b) { return Math.abs(b.effect) - Math.abs(a.effect); });
    var reasons = contrib.slice(0, 3).map(function (r) {
      fx.c = r.effect;
      return { key: r.key, text: r.text || reasonText(park, r.key, fx, ds, inputs), effectPct: Math.round((Math.exp(r.effect) - 1) * 100) };
    });
    var L = levelFor(park, value, p), sc = fx.meta.sched;
    return {
      park: park, date: ds, dow: DOW3[dowOf(ds)], horizonDays: h,
      value: Math.round(value * 10) / 10, lo: Math.round(value / spread * 10) / 10, hi: Math.round(value * spread * 10) / 10,
      level: L.level, word: L.word, pct: Math.round(L.pct * 100) / 100, band: L.band,
      confidence: { word: acc.word, hitWithin1: acc.hit1, bandAcc: acc.band, basis: acc.basis },
      reasons: reasons, dayType: dt, notes: (fx.meta.ev && fx.meta.ev.notes) || [],
      hours: { open: sc.open, close: sc.close, len: sc.len, party: !!fx.x.party, earlyClose: sc.earlyClose, extEvening: sc.extEvening, earlyEntry: sc.earlyEntry },
      model: { source: cf.source, calibration: Math.round(cal * 1000) / 1000, calibrationN: calN, logValue: lv, ownLogValue: lvOwn, qtWeight: qw, baked: !!(bk && bk.lv != null), accKey: accKey }
    };
  }

  function accuracyFor(h, p, source) {
    var A = (p.accuracy && p.accuracy[source]) || (p.accuracy && p.accuracy.prior) || [];
    var row = null;
    for (var i = 0; i < A.length; i++) if (h <= A[i].maxH) { row = A[i]; break; }
    if (!row) row = A.length ? A[A.length - 1] : { hit1: null, band: null, sdz: 1.0, basis: "none" };
    var word = row.hit1 == null ? "Rough" : row.hit1 >= 0.62 ? "Good" : row.hit1 >= 0.48 ? "Fair" : "Rough";
    return { hit1: row.hit1, band: row.band, spearman: row.spearman, sdz: row.sdz || 1, word: word, basis: row.basis || "", key: source };
  }

  /* ---------------- hourly profile ---------------- */
  // expected park-average wait at clock hour hr relative to the day value (shape by fraction of the operating day)
  function profileAt(park, sc, hr, priors) {
    var p = P(priors), prof = (p.parks[park] && p.parks[park].profile) || [1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    if (!sc || sc.open == null) return 1;
    // learned clock-hour shape (wait at that hour / day value), from our own 15-minute samples; the generic profile otherwise
    var hs = p.parks[park] && p.parks[park].hourShape;
    if (hs && hr >= sc.open && hr < (sc.close || 24)) { var hv = hs[Math.floor(hr)]; if (hv != null) return hv; }
    var f = clamp((hr - sc.open) / Math.max(1, sc.len), 0, 0.9999) * prof.length, i = Math.floor(f), t = f - i - 0.5;
    var a = prof[i], b = t >= 0 ? prof[Math.min(prof.length - 1, i + 1)] : prof[Math.max(0, i - 1)];
    return a + (b - a) * Math.abs(t);
  }
  function meanProfile(park, sc, h0, h1, priors) {
    if (h1 <= h0) return null;
    var s = 0, n = 0;
    for (var h = h0; h < h1 - 1e-9; h += 0.25) { s += profileAt(park, sc, h + 0.125, priors); n++; }
    return n ? s / n : null;
  }
  function hourlyOutlook(fc, fromHour, priors) {
    var sc = fc.hours, out = [];
    if (sc.open == null) return out;
    var start = Math.max(Math.floor(sc.open), Math.floor(fromHour == null ? sc.open : fromHour));
    for (var h = start; h < sc.close; h++) out.push({ hour: h, wait: Math.round(fc.value * profileAt(fc.park, sc, h + 0.5, priors)) });
    return out;
  }

  /* ---------------- liveCorrect ---------------- */
  // prior: dayForecast(). observedSoFar: {mean, fromHour} (avg park wait since opening, same ride set as the
  //   day value) OR [{hour, wait}] samples. timeOfDay: decimal local hour now.
  function liveCorrect(prior, observedSoFar, timeOfDay, priors) {
    var p = P(priors), sc = prior.hours, hasShape = !!(p.parks[prior.park] && p.parks[prior.park].hourShape), K = hasShape ? ((p.live && p.live.Kshape) || 0.5) : ((p.live && p.live.K) || 1.0);
    var res = { park: prior.park, date: prior.date, priorValue: prior.value, value: prior.value, ratio: 1, weight: 0, text: null, restOfDay: [], restMean: null, level: prior.level, word: prior.word, pct: prior.pct, live: false };
    if (sc.open == null || timeOfDay == null) return res;
    var obsMean = null, from = sc.open, to = Math.min(timeOfDay, sc.close), expAt = null, covered = null;
    if (Array.isArray(observedSoFar)) {
      var s = observedSoFar.filter(function (o) { return o && o.wait != null && o.hour >= sc.open && o.hour <= to; });
      if (s.length) {
        obsMean = s.reduce(function (a, o) { return a + o.wait; }, 0) / s.length; from = Math.min.apply(null, s.map(function (o) { return o.hour; }));
        // compare each sample with the forecast for its own hour: a phone that only looked at 9 AM and 1:30 PM must not be
        // judged against the whole 9-to-1:30 average (Dec 25 2026: HS read as a 2 that way)
        expAt = s.reduce(function (a, o) { return a + profileAt(prior.park, sc, o.hour, p); }, 0) / s.length;
        var slots = {}; s.forEach(function (o) { slots[Math.floor(o.hour * 2)] = 1; }); covered = Object.keys(slots).length * 0.5;
      }
    } else if (observedSoFar && observedSoFar.mean != null) { obsMean = observedSoFar.mean; if (observedSoFar.fromHour != null) from = observedSoFar.fromHour; }
    var elapsed = to - Math.max(from, sc.open);
    if (covered != null) elapsed = Math.min(elapsed, covered);
    if (obsMean == null || elapsed < 0.25) { res.restOfDay = hourlyOutlook(prior, timeOfDay, p); res.restMean = mean(res.restOfDay); return res; }
    var expSoFar = prior.value * (expAt != null ? expAt : meanProfile(prior.park, sc, Math.max(from, sc.open), to, p));
    var r = clamp(obsMean / Math.max(1, expSoFar), 0.35, 2.8), w = elapsed / (elapsed + K);
    var value = prior.value * Math.pow(r, w);
    res.value = Math.round(value * 10) / 10; res.ratio = Math.round(r * 100) / 100; res.weight = Math.round(w * 100) / 100; res.live = true;
    res.observedMean = Math.round(obsMean * 10) / 10; res.expectedSoFar = Math.round(expSoFar * 10) / 10;
    var pctDiff = Math.round((r - 1) * 100);
    res.text = Math.abs(pctDiff) < 8 ? "Running about as forecast" : "Running " + (pctDiff > 0 ? "busier" : "quieter") + " than forecast by " + Math.abs(pctDiff) + "%";
    var fc2 = Object.assign({}, prior, { value: value });
    res.restOfDay = timeOfDay < sc.close ? hourlyOutlook(fc2, timeOfDay, p) : [];
    res.restMean = mean(res.restOfDay);
    var L = levelFor(prior.park, value, p, { observed: w >= 0.5 }); res.level = L.level; res.word = L.word; res.pct = Math.round(L.pct * 100) / 100; res.band = L.band;
    return res;
  }
  function mean(arr) { if (!arr || !arr.length) return null; return Math.round(arr.reduce(function (a, o) { return a + (o.wait != null ? o.wait : o); }, 0) / arr.length * 10) / 10; }

  /* ---------------- weather & exposure ---------------- */
  function wxSeverity(w) {
    if (!w) return { rain: 0, thunder: 0, heat: 0, any: 0 };
    var r = clamp(((w.rain || 0) - 0.3) / 0.5, 0, 1), t = clamp(((w.thunder || 0) - 0.2) / 0.5, 0, 1), h = clamp(((w.feelsMax || 80) - 92) / 12, 0, 1);
    return { rain: r, thunder: t, heat: h, any: Math.max(r, t, h) };
  }
  function wxPenalty(park, w, priors) {
    var p = P(priors), ex = p.exposure[park], s = wxSeverity(w);
    return 0.35 * s.rain * ex.rain + 0.40 * s.thunder * ex.thunder + 0.30 * s.heat * ex.heat;
  }

  /* ---------------- bestPark ---------------- */
  // perParkForecasts: {mk: fc|{fc, live}, ...}; context: {now (decimal hour, null = planning a whole day),
  //   weather: {rain, thunder, feelsMax} for the remaining park hours (or per park {mk:{...}}),
  //   down: {mk: number of headliners down}, minutesOverride: {mk: expected minutes for this user's ride list}}
  function bestPark(ds, perParkForecasts, context, priors) {
    var p = P(priors); context = context || {};
    var rows = [], now = context.now;
    Object.keys(perParkForecasts).forEach(function (park) {
      var e = perParkForecasts[park]; if (!e) return;
      var fc = e.fc || e, live = e.live || null, sc = fc.hours;
      if (sc.open == null) return;
      var from = now == null ? sc.open : Math.max(now, sc.open), left = sc.close - from;
      var minutes;
      if (context.minutesOverride && context.minutesOverride[park] != null) minutes = context.minutesOverride[park];
      else if (live && live.restMean != null && now != null) minutes = live.restMean;
      else if (now != null) { var dv = live ? live.value : fc.value; minutes = dv * (meanProfile(park, sc, from, sc.close, p) || 1); }
      else minutes = fc.value;
      minutes *= (p.parks[park].riderFactor || 1);
      var w = context.weather ? (context.weather[park] || context.weather) : null;
      if (w && w.rain == null && w.thunder == null && w.feelsMax == null) w = null;
      var wp = wxPenalty(park, w, p), down = (context.down && context.down[park]) || 0, dp = Math.min(0.3, 0.06 * down);
      var hp = left <= 0 ? Infinity : left < 3 ? (3 - left) * 0.35 : 0;
      var cost = minutes * (1 + wp) * (1 + dp) * (1 + hp);
      rows.push({ park: park, name: PARK_NAME[park], minutes: Math.round(minutes * 10) / 10, hoursLeft: Math.round(left * 10) / 10, close: sc.close, wxPenalty: Math.round(wp * 100) / 100, downPenalty: dp, cost: cost, level: live && live.live ? live.level : fc.level, word: live && live.live ? live.word : fc.word, party: sc.party, liveText: live && live.text });
    });
    var open = rows.filter(function (r) { return r.hoursLeft >= 1.5; });
    var pool = open.length ? open : rows.filter(function (r) { return r.hoursLeft > 0; });
    pool.sort(function (a, b) { return a.cost - b.cost; });
    rows.sort(function (a, b) { return a.cost - b.cost; });
    if (!pool.length) return { pick: null, headline: "All parks are closed for the day", reasons: [], ranking: rows };
    var best = pool[0], others = pool.slice(1), reasons = [];
    if (others.length) {
      var lo = Math.round(Math.min.apply(null, others.map(function (r) { return r.minutes; }))), hi = Math.round(Math.max.apply(null, others.map(function (r) { return r.minutes; })));
      if (best.minutes <= lo) reasons.push("Shortest expected waits: ~" + Math.round(best.minutes) + " min average vs " + (lo === hi ? lo : lo + "–" + hi) + " elsewhere");
      else reasons.push("~" + Math.round(best.minutes) + " min average waits; the parks with shorter waits lose out on weather, hours or ride closures");
    }
    if (best.liveText) reasons.push(best.liveText + " so far today");
    var w0 = context.weather ? (context.weather[best.park] || context.weather) : null, sev = wxSeverity(w0);
    if (sev.any > 0.3 && p.exposure[best.park].rain <= 0.5) reasons.push("More indoor and covered queues for " + (sev.heat >= Math.max(sev.rain, sev.thunder) ? "the heat" : "the rain"));
    var shut = rows.filter(function (r) { return r !== best && (r.party || r.hoursLeft < 3) && r.hoursLeft >= 0; });
    shut.slice(0, 1).forEach(function (r) { reasons.push(r.name + (r.party ? " closes " + fmtHour(r.close) + " (party night)" : " only has " + r.hoursLeft + " h left")); });
    if (best.level <= 3) reasons.push(best.name + " is " + best.word.toLowerCase() + " by its own standards (level " + best.level + ")");
    return { pick: best.park, name: best.name, headline: "Best park " + (now == null ? "for " + ds : "right now") + ": " + best.name, reasons: reasons.slice(0, 3), ranking: rows.map(function (r) { return { park: r.park, minutes: r.minutes, hoursLeft: r.hoursLeft, level: r.level, word: r.word, cost: Math.round(r.cost * 10) / 10 }; }) };
  }

  function wxTip(sev) {
    return sev.heat >= Math.max(sev.rain, sev.thunder) ? "Very hot: plan air-conditioned breaks, shade and plenty of water" : "Rough weather: pack ponchos and keep indoor rides for the worst of it";
  }
  /* Walkway crowding around the nighttime spectacular. Crowd levels come from posted ride waits, which DROP in the evening while
   * guests pack the walkways for the fireworks (a guest report, MK Sat 2026-12-12 7-8 PM, level 8 day: "couldn't leave Main Street").
   * On busy days (level 7+) warn about the areas that jam. fireworks: [decimal hours] for that park-day when known. */
  var JAM = { mk: "Main Street and the castle hub (shops included)", ep: "World Showcase walkways around the lagoon", hs: "Hollywood and Sunset Boulevards" };
  function crowdingTip(park, level, sc, fireworks, now, verdict) {
    if (!JAM[park] || level < 7 || verdict === "UNKNOWN" || (verdict === "SKIP" && sc && now != null && now >= sc.close - 0.5)) return null;
    var fw = (fireworks || []).filter(function (h) { return h != null && (now == null || h + 0.5 > now); }).sort(function (a, b) { return a - b; });
    if (fw.length) return JAM[park] + " get packed from about " + fmtHour(Math.max(sc && sc.open != null ? sc.open : 0, fw[0] - 1)) + " until about " + fmtHour(fw[0] + 0.5) + " (" + (park === "hs" ? "nighttime show" : "fireworks") + " at " + fmtHour(fw[0]) + "). Shop or cross the park outside that window.";
    if (now != null && fireworks && fireworks.length) return null;   // tonight's show is already over
    return JAM[park] + " get packed in the hour before the " + (park === "hs" ? "nighttime show" : "fireworks") + " and for about 30 minutes after. Shop or cross the park outside that window.";
  }
  /* ---------------- goVerdict ("Should I go?") ---------------- */
  // args: {park, today: fc, live?: liveCorrect(), week: [fc for the next 6 days of this park], others: {park: fc|{fc,live}},
  //        now: decimal hour | null (planning), weather: {rain, thunder, feelsMax, clearsAt} for the rest of the park day,
  //        weekWeather?: {date: {rain,thunder,feelsMax}}, flexibleDay=true, flexiblePark=true, down?: {park:n}, fireworks?: [decimal hours]}
  function goVerdict(args, priors) {
    var p = P(priors), T = p.verdict || {};
    var fc = args.today, live = args.live && args.live.live ? args.live : null, park = args.park || fc.park, sc = fc.hours;
    var now = args.now, flexDay = args.flexibleDay !== false, flexPark = args.flexiblePark !== false;
    var level = live ? live.level : fc.level, value = live ? live.value : fc.value, word = live ? live.word : fc.word;
    var from = now == null ? sc.open : Math.max(now, sc.open), left = sc.close - from, reasons = [], tips = [];
    var out = function (code, headline, extra) {
      var ct = crowdingTip(park, level, sc, args.fireworks, now, code);
      var tl = ct ? [ct].concat(tips.filter(function (t) { return t !== ct; })) : tips;
      if (fc.notes && fc.notes.length && code !== "UNKNOWN") tl = fc.notes.concat(tl);
      return Object.assign({ verdict: code, headline: headline, level: level, word: word, value: value, reasons: reasons.slice(0, 3), tips: tl, confidence: fc.confidence }, extra || {});
    };
    if (sc.open == null) return out("UNKNOWN", "No park hours published for this day yet");
    if (left < (T.minHoursLeft || 1.5)) {
      // name a park that is still open long enough, if any
      var later = null;
      Object.keys(args.others || {}).forEach(function (k) {
        var o = args.others[k], ofc = o && (o.fc || o); if (!ofc || !ofc.hours || ofc.hours.open == null || k === park) return;
        var ol = ofc.hours.close - (now == null ? ofc.hours.open : Math.max(now, ofc.hours.open));
        if (ol >= 2.5 && (!later || ol > later.left)) later = { park: k, left: ol, close: ofc.hours.close };
      });
      if (later && left > 0) tips.push(PARK_NAME[later.park] + " is open until " + fmtHour(later.close) + " if you still want a park today");
      return out("SKIP", left <= 0 ? PARK_NAME[park] + " is closed for the day" : "Not worth it today — " + PARK_NAME[park] + " closes at " + fmtHour(sc.close), { reasonCode: "hours", altPark: later ? later.park : null });
    }
    // (a) today vs this park's typical
    reasons.push((live ? "Today is running " : "Forecast: ") + word.toLowerCase() + " for " + PARK_NAME[park] + " (level " + level + "/10)");
    if (live && live.text) reasons.push(live.text);
    if (fc.hours.party) reasons.push("Party night: closes " + fmtHour(sc.close) + " for day guests");
    // (b) better day in the next 6 days
    var bestDay = null;
    (args.week || []).forEach(function (d) {
      if (!d || d.hours.open == null) return;
      var wx = args.weekWeather && args.weekWeather[d.date], pen = wxPenalty(park, wx, p);
      var c = d.value * (1 + pen);
      if (!bestDay || c < bestDay.cost) bestDay = { fc: d, cost: c };
    });
    var todayCost = value * (1 + wxPenalty(park, args.weather, p));
    var gainDay = bestDay ? 1 - bestDay.cost / todayCost : 0;
    var dayLevelGap = bestDay ? level - bestDay.fc.level : 0;
    // other park today
    var alt = null;
    if (flexPark && args.others) {
      var all = {}; all[park] = { fc: fc, live: args.live };
      Object.keys(args.others).forEach(function (k) { if (k !== park) all[k] = args.others[k]; });
      var bp = bestPark(fc.date, all, { now: now, weather: args.weatherByPark || args.weather, down: args.down }, p);
      var me = bp.ranking.filter(function (r) { return r.park === park; })[0];
      if (bp.pick && bp.pick !== park && me) {
        var a = bp.ranking.filter(function (r) { return r.park === bp.pick; })[0];
        alt = { park: bp.pick, gain: 1 - a.cost / me.cost, minutes: a.minutes, myMinutes: me.minutes, level: a.level };
      }
    }
    // (c) weather for the remaining hours
    var sev = wxSeverity(args.weather), wxBad = sev.thunder >= 0.6 || sev.rain >= 0.8 || sev.heat >= 0.9;
    // evening option
    var eveStart = Math.max(T.eveningHour || 17, from), evening = null;
    if (sc.close - eveStart >= 3 && (now == null || now < eveStart - 0.5)) {
      var restM = meanProfile(park, sc, from, sc.close, p), eveM = meanProfile(park, sc, eveStart, sc.close, p);
      evening = { gain: 1 - eveM / restM, start: eveStart };
    }
    var g = T;
    var dayName = bestDay ? (bestDay.fc.horizonDays === 1 && now != null ? "Tomorrow" : DOW[dowOf(bestDay.fc.date)]) : null;
    // storms later in the day, with a few good hours before them: go early (and know where to shelter)
    var W = args.weather || {};
    if (wxBad && W.startsAt != null && W.startsAt - from >= 3 && level < (T.skipMinLevel || 9)) {
      var indoor = null;
      PARKS.forEach(function (k) { if (args.others && (args.others[k] || k === park) && (!indoor || p.exposure[k].thunder < p.exposure[indoor].thunder)) indoor = k; });
      tips.push("Storms likely from about " + fmtHour(W.startsAt) + (W.clearsAt != null ? " until " + fmtHour(W.clearsAt) : "") + ": outdoor rides may pause for lightning");
      if (indoor && indoor !== park) tips.push(PARK_NAME[indoor] + " has more indoor rides and covered queues for the stormy hours");
      else tips.push("Save indoor rides and shows for the stormy hours");
      return out("GO_EARLY", "Go early — storms likely from " + fmtHour(W.startsAt), { before: W.startsAt, indoorPark: indoor });
    }
    if (wxBad && args.weather && args.weather.clearsAt != null && sc.close - args.weather.clearsAt >= 2.5) {
      tips.push("Storms/rain should ease by about " + fmtHour(args.weather.clearsAt));
      return out("GO_LATER", "Go after " + fmtHour(args.weather.clearsAt) + " — wait out the weather", { after: args.weather.clearsAt });
    }
    // bad weather that doesn't clear in time: a drier (or cooler) day this week that isn't busier is the better call
    if (wxBad && flexDay && args.weekWeather) {
      var dry = null;
      (args.week || []).forEach(function (d) {
        if (!d || d.hours.open == null) return;
        var ww = args.weekWeather[d.date]; if (!ww || wxSeverity(ww).any >= 0.3) return;
        if (d.level <= level + 1 && (!dry || d.value < dry.value)) dry = d;
      });
      if (dry) {
        var dn = dry.horizonDays === 1 && now != null ? "Tomorrow" : DOW[dowOf(dry.date)];
        reasons.push((sev.heat >= Math.max(sev.rain, sev.thunder) ? "Dangerous heat" : "Storms or heavy rain") + " for most of the park day");
        tips.push(wxTip(sev));
        return out("OTHER_DAY", "Go another day — " + dn + " looks " + (sev.heat >= Math.max(sev.rain, sev.thunder) ? "cooler" : "drier"), { betterDate: dry.date, reasonCode: "weather" });
      }
    }
    if (level <= (g.goMaxLevel || 3) && !wxBad) {
      if (alt && alt.gain >= (g.altParkGain || 0.25) + 0.1) tips.push(PARK_NAME[alt.park] + " is even lighter: ~" + Math.round(alt.minutes) + " min vs ~" + Math.round(alt.myMinutes));
      return out("GO", "Go — it's a " + word.toLowerCase() + " day");
    }
    if (alt && alt.gain >= (g.altParkGain || 0.25) && level >= 4) {
      reasons.push(PARK_NAME[alt.park] + ": ~" + Math.round(alt.minutes) + " min average waits vs ~" + Math.round(alt.myMinutes) + " here");
      return out("OTHER_PARK", "Go to " + PARK_NAME[alt.park] + " instead", { altPark: alt.park });
    }
    if (flexDay && bestDay && level >= (g.otherDayMinLevel || 6) && gainDay >= (g.otherDayGain || 0.2) && dayLevelGap >= 2) {
      reasons.push(dayName + " looks much better: level " + bestDay.fc.level + " (~" + Math.round(bestDay.fc.value) + " min) vs " + level + " today");
      return out("OTHER_DAY", "Go another day — " + dayName + " looks much better", { betterDate: bestDay.fc.date });
    }
    if (level >= (g.skipMinLevel || 9)) {
      if (evening && evening.gain >= 0.15) tips.push("If you must go: arrive at opening or after " + fmtHour(evening.start) + ", when waits drop ~" + Math.round(evening.gain * 100) + "%");
      else tips.push("If you must go: arrive before opening and use Lightning Lane for headliners");
      return out("SKIP", "Skip today if you can — one of " + PARK_NAME[park] + "'s busiest days", { reasonCode: "busy" });
    }
    if (level >= (g.laterMinLevel || 7) && evening && evening.gain >= (g.eveningGain || 0.15)) {
      reasons.push("Waits usually drop about " + Math.round(evening.gain * 100) + "% after " + fmtHour(evening.start) + " (park open until " + fmtHour(sc.close) + ")");
      return out("GO_LATER", "Go after " + fmtHour(evening.start), { after: evening.start });
    }
    if (level >= 7) {
      tips.push("Busy: arrive at opening and do headliners first");
      return out("GO", "Go, but plan carefully — it's busy", { careful: true });
    }
    if (flexDay && bestDay && gainDay >= (g.otherDayGainMid || 0.3) && dayLevelGap >= 3) {
      reasons.push(dayName + ": level " + bestDay.fc.level + " vs " + level + " today");
      return out("OTHER_DAY", "Go another day — " + dayName + " looks much better", { betterDate: bestDay.fc.date });
    }
    if (wxBad) tips.push(wxTip(sev));
    return out("GO", level <= (g.goMaxLevel || 3) ? "Go — it's a " + word.toLowerCase() + " day, but mind the weather" : "Go — a typical day for " + PARK_NAME[park]);
  }

  /* ---------------- pipeline: learning ---------------- */
  // records: [{park, date, value (observed day value, minutes), inputs (as for dayForecast, without weather if
  //   not archived)}]. Returns {park: {b, coef, n, lambda}} to store in priors.fitted. Prior-centred ridge:
  //   minimise sum w_i (y_i - b - x_i.beta)^2 + lambda * sum_j (beta_j - prior_j)^2 + lambda0 (b - b0)^2.
  function fit(records, priors, opts) {
    var p = P(priors); opts = opts || {};
    var lambda = opts.lambda != null ? opts.lambda : 12, lambda0 = opts.lambda0 != null ? opts.lambda0 : 1, hl = opts.halfLifeDays || 240;
    var out = {};
    PARKS.forEach(function (park) {
      var rs = records.filter(function (r) { return r.park === park && r.value > 0; });
      if (rs.length < (opts.minRows || 14)) return;
      var pc = coefsFor(park, Object.assign({}, p, { fitted: null })), names = {}, last = 0;
      var X = rs.map(function (r) { var f = features(park, r.date, r.inputs, p).x; for (var k in f) names[k] = 1; last = Math.max(last, dnum(r.date)); return f; });
      if (rs.filter(function (r) { return r.inputs && r.inputs.lastYear; }).length < (opts.minLyRows || 60)) { delete names.ly; delete names.lyw; delete names.ly2w; }
      Object.keys(names).forEach(function (k) { var c = 0; X.forEach(function (f) { if (f[k]) c++; }); if (c < (opts.minFeatRows || 8)) delete names[k]; });
      (opts.exclude || []).forEach(function (k) { delete names[k]; });
      var keys = Object.keys(names).sort(), m = keys.length + 1;
      var A = [], bvec = [], i, j;
      for (i = 0; i < m; i++) { A.push(new Array(m).fill(0)); bvec.push(0); }
      rs.forEach(function (r, ri) {
        var w = Math.pow(0.5, (last - dnum(r.date)) / hl), xv = [1].concat(keys.map(function (k) { return X[ri][k] || 0; })), y = Math.log(r.value);
        for (i = 0; i < m; i++) { bvec[i] += w * xv[i] * y; for (j = 0; j < m; j++) A[i][j] += w * xv[i] * xv[j]; }
      });
      var prior = [pc.b].concat(keys.map(function (k) { return pc.coef[k] || 0; }));
      A[0][0] += lambda0; bvec[0] += lambda0 * prior[0];
      for (i = 1; i < m; i++) { var lam = keys[i - 1].indexOf("dow") === 0 ? lambda * 0.5 : lambda; A[i][i] += lam; bvec[i] += lam * prior[i]; }
      var sol = solve(A, bvec); if (!sol) return;
      var coef = {}; keys.forEach(function (k, ix) { coef[k] = Math.round(sol[ix + 1] * 10000) / 10000; });
      for (var k in pc.coef) if (!(k in coef)) coef[k] = pc.coef[k];
      out[park] = { b: Math.round(sol[0] * 10000) / 10000, coef: coef, n: rs.length, lambda: lambda, through: dstr(last) };
    });
    return out;
  }
  function solve(A, b) { // Gaussian elimination with partial pivoting
    var n = b.length, M = A.map(function (r, i) { return r.slice().concat([b[i]]); }), i, j, k;
    for (i = 0; i < n; i++) {
      var mx = i; for (k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[mx][i])) mx = k;
      var t = M[i]; M[i] = M[mx]; M[mx] = t;
      if (Math.abs(M[i][i]) < 1e-12) return null;
      for (k = i + 1; k < n; k++) { var f = M[k][i] / M[i][i]; for (j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) { var s = M[i][n]; for (j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
    return x;
  }
  // Nightly bias calibration per park x day type: shrunk geometric mean of observed/predicted over the last N days.
  // scored: [{park, date, dayType, observed, predicted}] (predicted = the prior forecast made for that day).
  function learnCalibration(scored, opts) {
    opts = opts || {}; var k0 = opts.shrink || 10, cells = {};
    var minAbs = opts.minEffect || 0;
    scored.forEach(function (s) {
      if (!(s.observed > 0 && s.predicted > 0)) return;
      var key = s.park + "|" + s.dayType; (cells[key] = cells[key] || []).push(Math.log(s.observed / s.predicted));
    });
    var out = {};
    Object.keys(cells).forEach(function (key) {
      var a = cells[key], pk = key.split("|")[0], dt = key.split("|")[1], m = a.reduce(function (x, y) { return x + y; }, 0) / a.length;
      var shr = a.length / (a.length + k0);
      if (Math.abs(m * shr) < minAbs) return;
      (out[pk] = out[pk] || {})[dt] = { mult: Math.round(Math.exp(m * shr) * 1000) / 1000, n: a.length };
    });
    if (opts.source) out.source = opts.source;
    return out;
  }
  // Level cut points (minutes) from a list of daily values (observed, or bootstrap draws).
  function levelCuts(values) {
    var s = values.filter(function (v) { return v > 0; }).sort(function (a, b) { return a - b; });
    var cuts = []; for (var i = 1; i <= 9; i++) cuts.push(Math.round(quantile(s, i / 10) * 10) / 10);
    return cuts;
  }
  function lognormalCuts(medianValue, sigma) { var c = []; for (var i = 1; i <= 9; i++) c.push(Math.round(medianValue * Math.exp(sigma * normInv(i / 10)) * 10) / 10); return c; }
  // Rank correlation helper for the scorecard
  function spearman(a, b) {
    function rk(v) { var ix = v.map(function (x, i) { return [x, i]; }).sort(function (p, q) { return p[0] - q[0]; }), r = new Array(v.length), i = 0; while (i < ix.length) { var j = i; while (j + 1 < ix.length && ix[j + 1][0] === ix[i][0]) j++; for (var k = i; k <= j; k++) r[ix[k][1]] = (i + j) / 2; i = j + 1; } return r; }
    var ra = rk(a), rb = rk(b), n = a.length, ma = (n - 1) / 2, sa = 0, sb = 0, sab = 0;
    for (var i = 0; i < n; i++) { sa += (ra[i] - ma) * (ra[i] - ma); sb += (rb[i] - ma) * (rb[i] - ma); sab += (ra[i] - ma) * (rb[i] - ma); }
    return sab / Math.sqrt(sa * sb);
  }

  /* ---------------- adapters (pure) ---------------- */
  // ThemeParks.wiki /schedule entries for one date -> schedule input
  function fromTpwSchedule(entries, ds) {
    var day = (entries || []).filter(function (e) { return e.date === ds; });
    var op = day.filter(function (e) { return e.type === "OPERATING"; })[0];
    if (!op) return null;
    var multi = null;
    (op.purchases || []).forEach(function (pu) { if (/multi pass/i.test(pu.name) && pu.price && pu.price.amount) multi = pu.price.amount / 100; });
    return { open: op.openingTime, close: op.closingTime, llMulti: multi,
      events: day.filter(function (e) { return e.type === "TICKETED_EVENT"; }).map(function (e) { return { type: e.type, description: e.description, start: e.openingTime, end: e.closingTime }; }) };
  }
  // median Multi Pass price over date±10 days from a {date: price} map
  function llMedian10(prices, ds) {
    var n = dnum(ds), a = [];
    for (var i = -10; i <= 10; i++) { var v = prices[dstr(n + i)]; if (v != null) a.push(v); }
    return a.length >= 5 ? median(a) : null;
  }

  var api = {
    version: "2.1.0",
    PARKS: PARKS, PARK_NAME: PARK_NAME,
    setPriors: function (p) { _priors = p; return api; }, getPriors: function () { return _priors; },
    dayForecast: dayForecast, liveCorrect: liveCorrect, bestPark: bestPark, goVerdict: goVerdict,
    levelFor: levelFor, levelWord: levelWord, hourlyOutlook: hourlyOutlook, profileAt: profileAt, meanProfile: meanProfile,
    features: features, ruleTags: ruleTags, scheduleInfo: scheduleInfo, eventInfo: eventInfo, dayType: dayType, coefsFor: coefsFor,
    fit: fit, learnCalibration: learnCalibration, levelCuts: levelCuts, lognormalCuts: lognormalCuts, widenCuts: widenCuts, spearman: spearman,
    fromTpwSchedule: fromTpwSchedule, llMedian10: llMedian10, wxPenalty: wxPenalty,
    lyDate: lyDate,
    util: { dnum: dnum, dstr: dstr, dowOf: dowOf, fmtHour: fmtHour, normCdf: normCdf, normInv: normInv, median: median, quantile: quantile, hhmm: hhmm, easter: easter, nthDow: nthDow }
  };
  root.MC = root.MC || {}; root.MC.crowd = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);

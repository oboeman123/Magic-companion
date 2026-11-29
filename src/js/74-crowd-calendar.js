/* ---------- Crowd calendar (#calendar) ----------
   This week: 7 days x 4 parks (level, word, best park each day, weather, party / Early Entry / short-hours badges).
   Month view per park: every day with published hours (about 70 days ahead); later days are an "early estimate" from the
   event calendar, holidays and the weekday only. Tap any day for its reasons, hours and confidence. */
const isCalendar = () => location.hash === "#calendar";
const CAL_DAYS = 75;
let calPark = "mk", calAsked = "";
const calShort = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const calMonthFmt = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const calDayLabel = ds => calShort.format(new Date(ds + "T12:00:00Z"));
// The last date each park has published hours for (later dates are early estimates).
function lastPublished(park) {
  let last = "";
  Object.keys(sched).forEach(k => {
    if (!k.startsWith(park.id + "|") || !sched[k].days) return;
    Object.keys(sched[k].days).forEach(d => { if (d > last && sched[k].days[d].some(e => e.type === "OPERATING")) last = d; });
  });
  return last;
}
function calEnsure() {
  const today = dateKey(new Date()), keys = [];
  for (let i = 0; i <= CAL_DAYS; i += 7) keys.push(addDays(today, i));
  keys.push(addDays(today, CAL_DAYS));
  const sig = [...new Set(keys.map(k => k.slice(0, 7)))].join(",");
  if (calAsked === sig) return;
  calAsked = sig;
  ensureMonths(keys).then(() => { predTouch(); if (isCalendar()) renderCalendar(); });
}
// status of a park-day: "open" (hours published), "closed", "estimate" (beyond the published schedule), "loading"
function calStatus(park, ds) {
  const s = schedFor(park, ds);
  if (s) return "open";
  if (s === null) return ds <= lastPublished(park) ? "closed" : "estimate";
  return monthRec(park.id, ds) && monthRec(park.id, ds).err ? "estimate" : "loading";
}
function calBestPark(ds) {
  const per = {}, weather = {}, day = wxDay(ds), w = day && !day.climo ? MC.wx.dayInput(day) : null;
  PARKS.forEach(p => { if (schedFor(p, ds)) { per[p.key] = { fc: crowdForecast(p, ds) }; if (w) weather[p.key] = w; } });
  if (Object.keys(per).length < 2) return null;
  const bp = MC.crowd.bestPark(ds, per, { now: null, weather });
  return bp.pick ? parkByKey(bp.pick) : null;
}
function calCell(park, ds, opts) {
  const st = calStatus(park, ds), fc = crowdForecast(park, ds);
  // today's cell follows the live-tuned level while the park is open
  const f = ds === dateKey(new Date()) && st === "open" ? Object.assign({}, fc, { level: crowdToday(park).level, word: crowdToday(park).word }) : fc;
  const b = el("button", "cal-cell lv-" + lvBand(f.level) + " st-" + st + (opts && opts.best ? " best" : ""));
  b.type = "button";
  if (opts && opts.label) b.appendChild(el("span", "cal-pk", opts.label));
  if (st === "closed") b.appendChild(el("b", "", "–"));
  else if (st === "loading") b.appendChild(el("b", "", "…"));
  else { b.appendChild(el("b", "cal-lvl", String(f.level))); if (opts && opts.word) b.appendChild(el("small", "cal-word", f.word)); }
  if (st === "open") {
    const bd = dayBadges(park, ds, fc);
    if (bd.length) { const u = el("span", "cal-marks"); bd.forEach(([k, t]) => { const m = el("i", "cal-mark m-" + k); m.title = t; u.appendChild(m); }); b.appendChild(u); }
  }
  b.setAttribute("aria-label", `${park.name}, ${longDate(ds)}: ${st === "closed" ? "closed" : st === "loading" ? "loading" : "level " + f.level + ", " + f.word.toLowerCase()}${st === "estimate" ? ", early estimate" : ""}${opts && opts.best ? ", best park this day" : ""}`);
  b.onclick = () => calDaySheet(ds, b);
  return b;
}
function renderCalendar() {
  const out = $("out"); out.innerHTML = "";
  calEnsure();
  const page = makeFeaturePage("CROWD CALENDAR", "Crowd calendar", "How busy each park should be, from park hours, party nights, school breaks, holidays, events and the weather. Level 1 is a very quiet day for that park, 10 one of its busiest.");
  page.classList.add("cal-page");
  out.appendChild(page);
  const today = dateKey(new Date());
  // ---- this week
  const wk = el("section", "cal-week"); wk.setAttribute("aria-label", "This week");
  wk.appendChild(el("h3", "", "This week"));
  const legend = el("div", "cal-legend");
  [[1, "Very quiet"], [3, "Quiet"], [5, "Moderate"], [7, "Busy"], [9, "Very busy"]].forEach(([l, t]) => { const x = el("span", "cal-key lv-" + lvBand(l)); x.appendChild(el("i")); x.appendChild(document.createTextNode(t)); legend.appendChild(x); });
  wk.appendChild(legend);
  for (let i = 0; i < 7; i++) {
    const ds = addDays(today, i), row = el("div", "cw-day"), best = calBestPark(ds), day = wxDay(ds);
    const head = el("div", "cw-head");
    head.appendChild(el("span", "cw-date", i === 0 ? "Today" : i === 1 ? "Tomorrow" : calDayLabel(ds)));
    if (day) {
      const w = el("span", "cw-wx"); w.appendChild(wxIcon(day.icon));
      w.appendChild(el("span", "", day.climo ? `typical: ${Math.round(day.normalHigh || 0)}°` : `${day.feels[1]}° · ${day.rain}%${day.thunder >= 20 ? " ⚡" + day.thunder + "%" : ""}`));
      head.appendChild(w);
    }
    row.appendChild(head);
    const cells = el("div", "cw-parks");
    PARKS.forEach(p => cells.appendChild(calCell(p, ds, { label: p.code, word: true, best: best === p })));
    row.appendChild(cells);
    if (best) row.appendChild(el("div", "cw-best", `Best park: ${best.name}`));
    wk.appendChild(row);
  }
  page.appendChild(wk);
  // ---- month view for one park
  const mv = el("section", "cal-months"); mv.setAttribute("aria-label", "Month view");
  mv.appendChild(el("h3", "", "Month view"));
  const chips = el("div", "cal-parks"); chips.setAttribute("role", "group"); chips.setAttribute("aria-label", "Park");
  PARKS.forEach(p => { const b = el("button", "go-chip" + (p.key === calPark ? " on" : ""), p.name); b.type = "button"; b.setAttribute("aria-pressed", String(p.key === calPark)); b.onclick = () => { calPark = p.key; renderCalendar(); }; chips.appendChild(b); });
  mv.appendChild(chips);
  const park = parkByKey(calPark), lp = lastPublished(park);
  if (lp) mv.appendChild(el("p", "cal-note", `Hours are published through ${longDate(lp)}. Days after that are early estimates from events, holidays and the weekday, marked with a dotted outline.`));
  let month = "", grid = null;
  for (let i = 0; i <= CAL_DAYS; i++) {
    const ds = addDays(today, i);
    if (ds.slice(0, 7) !== month) {
      month = ds.slice(0, 7);
      mv.appendChild(el("h4", "cal-month-name", calMonthFmt.format(new Date(month + "-15T12:00:00Z"))));
      grid = el("div", "cal-grid"); grid.setAttribute("role", "grid");
      ["S", "M", "T", "W", "T", "F", "S"].forEach(d => grid.appendChild(el("span", "cal-dow", d)));
      const dow = new Date(ds + "T12:00:00Z").getUTCDay();
      for (let k = 0; k < dow; k++) grid.appendChild(el("span", "cal-pad"));
      mv.appendChild(grid);
    }
    const c = calCell(park, ds, {}); c.insertBefore(el("span", "cal-date", String(+ds.slice(8))), c.firstChild);
    if (i === 0) c.classList.add("today");
    grid.appendChild(c);
  }
  page.appendChild(mv);
  // ---- 7-day weather outlook
  const days = wxOutlook().slice(0, 7);
  const wsec = el("section", "cal-wx"); wsec.setAttribute("aria-label", "Weather outlook");
  wsec.appendChild(el("h3", "", "Weather outlook"));
  if (!days.length) wsec.appendChild(el("p", "cal-note", wxf.err ? "The forecast is unavailable right now." : "Loading the forecast…"));
  const ul = el("ul", "wx-days");
  days.forEach(d => {
    const li = el("li", "wx-day");
    li.appendChild(el("span", "wx-d-name", d.date === today ? "Today" : calDayLabel(d.date)));
    li.appendChild(wxIcon(d.icon));
    li.appendChild(el("span", "wx-d-temp", `${d.feels[0]}–${d.feels[1]}°F feels`));
    li.appendChild(el("span", "wx-d-rain", `Rain ${d.rain}%${d.thunder >= 10 ? ` · storms ${d.thunder}%` : ""}`));
    li.appendChild(el("span", "wx-d-head", d.headline + (d.best ? ` · nicest ${d.best.text}` : "")));
    li.appendChild(el("span", "wx-d-comfort", `${d.label}${d.normalHigh ? ` · normal high ${Math.round(d.normalHigh)}°F` : ""}`));
    ul.appendChild(li);
  });
  wsec.appendChild(ul);
  if (days.length) wsec.appendChild(el("p", "cal-note", `${wxf.fc && wxf.fc.source === "NWS" ? "National Weather Service" : "Open-Meteo"} forecast over park hours. Rain and storm chances are for the whole park day.`));
  page.appendChild(wsec);
  page.appendChild(calAccuracy());
}
// The honest accuracy note, from the backtest table shipped with the model (re-measured nightly by the pipeline).
function calAccuracy() {
  const box = el("section", "cal-accuracy"); box.setAttribute("aria-label", "How accurate is this?");
  box.appendChild(el("h3", "", "How accurate is this?"));
  const A = (CROWD_PRIORS && CROWD_PRIORS.accuracy && CROWD_PRIORS.accuracy[CROWD_PRIORS.fitted ? "fitted" : "prior"]) || [];
  const near = A[0], far = A[A.length - 1], pc = x => Math.round(x * 100) + "%";
  if (near && near.hit1 != null) {
    box.appendChild(el("p", "", `We tested this forecast against what actually happened on about 1,900 park-days (Aug 2025–Nov 2026). One to three days ahead it put days in the right order with a rank correlation of ${near.spearman.toFixed(2)} (1.0 would be perfect), picked the right quiet / moderate / busy band ${pc(near.band)} of the time and landed within one level ${pc(near.hit1)} of the time.` +
      (far && far !== near ? ` About a month ahead those figures are ${far.spearman.toFixed(2)}, ${pc(far.band)} and ${pc(far.hit1)}.` : "")));
  } else box.appendChild(el("p", "", "This forecast hasn’t been scored yet."));
  box.appendChild(el("p", "", "On the day it gets much better: the average wait seen by 10, 11 and 12 AM ranks how busy the whole day turns out with correlations of about 0.84, 0.90 and 0.93. That is why a park that is open today is tuned to the waits seen so far."));
  box.appendChild(el("p", "", "Every forecast is scored again each night as the app collects its own data, and these figures will be updated from those scores."));
  return box;
}
// Tap a day: every park's level, why, hours and confidence, the weather and the events that day.
function calDaySheet(ds, opener) {
  const body = $("sheetBody"); body.innerHTML = "";
  $("sheetTitle").textContent = longDate(ds);
  const day = wxDay(ds);
  $("sheetSub").textContent = day ? (day.climo ? `No forecast yet · ${day.headline}` : `${day.headline} · feels ${day.feels[0]}–${day.feels[1]}°F`) : "";
  const best = calBestPark(ds);
  if (best) body.appendChild(el("p", "cd-best", `Best park this day: ${best.name}`));
  PARKS.forEach(p => {
    const st = calStatus(p, ds), fc0 = crowdForecast(p, ds), s = schedFor(p, ds);
    const ct = ds === dateKey(new Date()) && s ? crowdToday(p) : null, f = ct ? Object.assign({}, fc0, { level: ct.level, word: ct.word }) : fc0;
    const sec = el("section", "cd-park lv-" + lvBand(f.level));
    const h = el("div", "cd-head"); h.appendChild(el("h3", "", p.name));
    if (st !== "closed") h.appendChild(levelChip(f.level, f.word));
    sec.appendChild(h);
    if (st === "closed") { sec.appendChild(el("p", "cd-hours", "Closed (no regular hours this day)")); body.appendChild(sec); return; }
    sec.appendChild(el("p", "cd-hours", s ? `Hours ${hoursLine(s)}` : st === "loading" ? "Loading hours…" : "Hours not published yet — early estimate"));
    if (s) { const b = dayBadges(p, ds, f); if (b.length) sec.appendChild(badgeList(b)); }
    if (f.reasons.length) { const ul = el("ul", "cd-reasons"); f.reasons.forEach(r => { const li = el("li", "reason " + (r.effectPct > 0 ? "up" : "down"), r.text); li.appendChild(el("small", "eff", r.effectPct > 0 ? " · busier" : " · quieter")); ul.appendChild(li); }); sec.appendChild(ul); }
    else sec.appendChild(el("p", "cd-reasons-none", "Nothing unusual: a typical day for this time of year."));
    if (ct && ct.liveText) sec.appendChild(el("p", "cd-live", ct.liveText + " so far today"));
    const conf = ct ? ct.conf : { word: f.confidence.word, note: confidenceNote(f) };
    sec.appendChild(el("p", "cd-conf conf-" + conf.word.toLowerCase(), `Confidence: ${st === "estimate" ? "Rough (early estimate)" : conf.word}. ${conf.note}`));
    body.appendChild(sec);
  });
  const evs = (EVENTS || []).filter(e => e.start <= ds && e.end >= ds && /school_break|holiday|party_night|rundisney|sports_event|festival|after_hours|closure|park_hours/.test(e.type));
  if (evs.length) {
    const sec = el("section", "cd-events"); sec.appendChild(el("h3", "", "On the calendar"));
    const ul = el("ul", "cd-events-list"); evs.slice(0, 8).forEach(e => ul.appendChild(el("li", "", e.name + (e.parks && e.parks[0] !== "ALL" ? ` (${e.parks.join(", ")})` : "")))); sec.appendChild(ul);
    if (evs.length > 8) sec.appendChild(el("p", "note", `and ${evs.length - 8} more`));
    body.appendChild(sec);
  }
  showSheet(opener);
}

/* ---------- Should I go? ----------
   An honest call, recommendation only (no prices or scores here; the park pages carry the numbers). MC.crowd.goVerdict
   weighs today's crowd forecast (live-corrected while the park is open) against the park's next six days and the other
   parks, the weather for the rest of the park day (MC.wx: storms, rain, heat), hours left, party-night early closes and
   headliners that are down. It can say: Go · Go early · Go later · Go to another park · Go another day · Skip. */
function parkClock(p, now) {   // is the park inside its posted hours, and how long until close
  const today = dateKey(new Date()), rec = monthRec(p.id, today);
  if (!rec || !rec.days) return null;
  const h = hoursFor(rec.days[today]);
  if (!h.op) return { open: false, none: true };
  const o = new Date(h.op.openingTime).getTime(), c = new Date(h.op.closingTime).getTime();
  return { open: now >= o && now < c, before: now < o, after: now >= c, mins: Math.round((c - now) / 60000), opens: o, closes: c };
}
const GO_GROUP = { GO: 0, GO_EARLY: 1, GO_LATER: 1, OTHER_PARK: 2, OTHER_DAY: 2, UNKNOWN: 2, SKIP: 3 };
const GO_ICON = { GO: "checkCircle", GO_EARLY: "clock", GO_LATER: "clock", OTHER_PARK: "swap", OTHER_DAY: "calendar", UNKNOWN: "info", SKIP: "xCircle" };
const shortDayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const shortDay = key => shortDayFmt.format(new Date(key + "T12:00:00Z"));
let goPick = "", goAsked = false;          // park chosen on the page ("" = the best park)
// Words only: drop levels, minutes and percentages from the model's reasons (the owner asked for less data here).
function plainReason(t) {
  return String(t)
    .replace(/\s*\(level \d+(\/10)?\)/g, "")
    .replace(/: ~\d+ min average waits vs ~\d+ here/, " should have noticeably shorter waits")
    .replace(/ looks much better: level \d+ \(~\d+ min\) vs \d+ today/, " should be noticeably quieter")
    .replace(/: level \d+ vs \d+ today/, " should be quieter")
    .replace(/ (by|than forecast by) \d+%$/, (m, a) => a === "by" ? "" : " than forecast")
    .replace(/Waits usually drop about \d+% after/, "Waits usually drop after")
    .replace(/: ~\d+ min vs ~\d+$/, "")
    .replace(/, when waits drop ~\d+%/, ", when waits drop");
}
// The verdict for one park on date ds (now = decimal hour for today, null when planning a whole day).
function goFor(park, ds, now) {
  const today = dateKey(new Date()), isToday = ds === today, s = schedFor(park, ds);
  const fc = crowdForecast(park, ds), live = isToday ? crowdToday(park).live : null;
  const week = []; for (let i = 1; i <= 6; i++) week.push(crowdForecast(park, addDays(ds, i)));
  const others = {}, weatherByPark = {}, weekWeather = {}, down = {};
  PARKS.forEach(p => {
    const ps = schedFor(p, ds); if (!ps) return;
    if (p !== park) others[p.key] = isToday ? { fc: crowdToday(p).fc, live: crowdToday(p).live } : { fc: crowdForecast(p, ds) };
    const w = wxRest(ds, now == null ? ps.open : Math.max(now, ps.open), ps.close); if (w) weatherByPark[p.key] = w;
    const d = data[p.id]; if (isToday && d && !d.err) down[p.key] = d.rides.filter(r => r.status === "DOWN" && r.rank && r.rank <= HEADLINER_RANK).length;
  });
  week.forEach(f => { const w = MC.wx.dayInput(wxDay(f.date)); if (w) weekWeather[f.date] = w; });
  const weather = s ? weatherByPark[park.key] || null : null;
  // tonight's fireworks / nighttime show times for this park (known for today only, from the live feed)
  const pd = data[park.id], fireworks = isToday && pd && !pd.err && pd.shows ? pd.shows.filter(x => x.kind === "fire").flatMap(x => x.times).filter(t => dateKey(new Date(t)) === ds).map(hourOfIso) : null;
  let v = MC.crowd.goVerdict({ park: park.key, today: fc, live, week, others, now, weather, weatherByPark, weekWeather, down, fireworks });
  // hours are published around this day but none for this park: it is closed, not "no hours yet"
  if (s === null && ds <= lastPublished(park)) v = Object.assign({}, v, { verdict: "SKIP", headline: `${park.name} is closed ${isToday ? "today" : "that day"}`, reasons: [], tips: [], altPark: null });
  return { v, park, ds, s, weather, fc };
}
// Today while any park still has 1.5 h or more (or hasn't opened); otherwise plan tomorrow.
function goDay() {
  const today = dateKey(new Date());
  const live = PARKS.some(p => { const s = schedFor(p, today); return s && Date.now() < s.closeMs - 90 * 60e3; });
  return live ? { ds: today, now: nowHour() } : { ds: addDays(today, 1), now: null };
}
function verdictCard(r, big) {
  const v = r.v, g = GO_GROUP[v.verdict] != null ? GO_GROUP[v.verdict] : 2;
  const sec = el("section", "go-verdict go-g" + g + " v-" + v.verdict.toLowerCase().replace(/_/g, "-") + (big ? "" : " small"));
  const ic = el("div", "gs"); ic.appendChild(icon(GO_ICON[v.verdict] || "info")); sec.appendChild(ic);
  const t = el("div", "go-text");
  t.appendChild(el(big ? "h2" : "h3", "go-head", v.headline));
  if (big) {
    const reasons = v.reasons.map(plainReason).filter(Boolean), tips = v.tips.map(plainReason);
    if (v.betterDate) reasons.unshift(`Better day: ${longDate(v.betterDate)}`);
    if (reasons.length) { const ul = el("ul", "go-reasons"); reasons.slice(0, 3).forEach(x => ul.appendChild(el("li", "", x))); t.appendChild(ul); }
    if (tips.length) { const ul = el("ul", "go-tips"); tips.slice(0, 2).forEach(x => ul.appendChild(el("li", "", x))); t.appendChild(ul); }
    if (v.altPark) { const a = el("a", "btn go-alt", `Open ${parkByKey(v.altPark).name}`); a.href = "#" + parkByKey(v.altPark).slug; a.appendChild(icon("chev")); t.appendChild(a); }
  }
  sec.appendChild(t);
  return sec;
}
function renderGo() {
  const out = $("out"); out.innerHTML = "";
  const page = makeFeaturePage("SHOULD I GO?", "Should I go?", "");
  page.classList.add("go-page");
  out.appendChild(page);
  const today = dateKey(new Date());
  if (PARKS.some(p => schedFor(p, today) === undefined)) {
    const failed = PARKS.every(p => { const m = monthRec(p.id, today); return m && !m.days && m.err && !m.busy; });
    page.appendChild(failed ? msgBox("Park hours aren’t available right now, so there’s no call yet. It tries again on every refresh.", "err") : msgBox("Loading park hours…", "loading"));
    return;
  }
  const { ds, now } = goDay();
  // the coming week's hours are needed to compare days; fetch the next month once if the week runs into it
  if (!goAsked && PARKS.some(p => schedFor(p, addDays(today, 14)) === undefined || schedFor(p, addDays(ds, 6)) === undefined)) {
    goAsked = true; ensureMonths([addDays(ds, 6), addDays(today, 14)]).then(() => { predTouch(); if (isGo()) renderGo(); });
  }
  const best = bestParkNow(), defaultKey = best.bp && best.bp.pick ? best.bp.pick : PARKS.find(p => schedFor(p, ds)) ? PARKS.find(p => schedFor(p, ds)).key : "mk";
  const key = goPick || defaultKey, park = parkByKey(key);
  page.appendChild(el("p", "page-lead go-when", now == null ? `Planning tomorrow, ${longDate(ds)}. Today’s park day is over.` : `An honest call for today, ${longDate(ds)}.`));
  // park picker
  const chips = el("div", "seg go-parks"); chips.setAttribute("role", "group"); chips.setAttribute("aria-label", "Which park?");
  PARKS.forEach(p => {
    const b = el("button", "go-chip"); b.type = "button";
    b.appendChild(document.createTextNode(p.code));
    if (p.key === defaultKey) { const st = icon("star", "best-star"); b.appendChild(st); }
    b.setAttribute("aria-pressed", String(p.key === key));
    b.setAttribute("aria-label", p.name + (p.key === defaultKey ? ", best park" : ""));
    b.onclick = () => { goPick = p.key; renderGo(); };
    chips.appendChild(b);
  });
  page.appendChild(chips);
  const r = goFor(park, ds, now);
  const vc = verdictCard(r, true); vc.style.setProperty("--pk", `var(--${park.key})`);
  vc.querySelector(".go-text").prepend(el("div", "go-park", park.name));
  page.appendChild(vc);
  // weather in words for the rest of the park day
  const wd = wxDay(ds);
  if (wd) { const w = el("div", "go-weather"); w.appendChild(wxIcon(wd.icon)); w.appendChild(el("span", "", `${wd.climo ? "No forecast yet; " + wd.headline.charAt(0).toLowerCase() + wd.headline.slice(1) : wd.headline}${!wd.climo && wd.best ? `. Most comfortable ${wd.best.text}` : ""}.`)); page.appendChild(w); }
  // the other parks, one line each
  page.appendChild(secHead("The other parks"));
  const list = el("ul", "list go-list");
  PARKS.filter(p => p !== park).forEach(p => {
    const li = el("li");
    if (!schedFor(p, ds)) { const r0 = el("div", "row no-lead go-row closed"); r0.appendChild(rowBody(p.name, [schedFor(p, ds) === null && ds <= lastPublished(p) ? "Closed" : "No hours posted"])); li.appendChild(r0); list.appendChild(li); return; }
    const x = goFor(p, ds, now), g = GO_GROUP[x.v.verdict] != null ? GO_GROUP[x.v.verdict] : 2;
    const row = el("button", "row go-row go-g" + g);
    row.type = "button"; row.onclick = () => { goPick = p.key; renderGo(); window.scrollTo(0, 0); };
    const ic = el("span", "go-dot"); ic.appendChild(icon(GO_ICON[x.v.verdict] || "info")); row.appendChild(ic);
    row.appendChild(rowBody(p.name, [plainReason(x.v.headline)]));
    row.appendChild(rowChev());
    li.appendChild(row); list.appendChild(li);
  });
  page.appendChild(list);
  // quietest days ahead for this park (words only)
  const ahead = []; for (let i = 1; i <= 13; i++) { const d = addDays(today, i), sd = schedFor(park, d); if (sd) ahead.push(crowdForecast(park, d)); }
  if (ahead.length >= 4) {
    const box = featurePanel(`Quieter days ahead at ${park.name}`, "The calmest days with posted hours in the next two weeks.");
    const q = ahead.slice().sort((a, b) => a.value - b.value).slice(0, 3).sort((a, b) => a.date.localeCompare(b.date));
    const ul = el("ul", "go-ahead"); q.forEach(f => { const li = el("li"); li.appendChild(el("b", "", shortDay(f.date))); li.appendChild(el("span", "go-word lv-" + lvBand(f.level), f.word)); ul.appendChild(li); }); box.appendChild(ul);
    const a = el("a", "more-link", "Full crowd calendar"); a.href = "#calendar"; a.appendChild(icon("chev")); box.appendChild(a);
    page.appendChild(box);
  }
  page.appendChild(el("p", "note", "Forecasts are estimates. While a park is open the call is tuned to the waits seen so far today, so check again before you leave."));
}

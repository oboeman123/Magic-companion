/* ---------- crowds today: level pills, the park crowd card, Best park today and the main page ----------
   Every number comes from MC.crowd via 52-predictions.js. (The old 0-100 "crowd index" from live waits, Lightning Lane
   bookings and Disney's Lightning Lane prices is gone: the price position was the weakest signal tested, Spearman 0.24-0.32.)
   Lightning Lane prices by day (from the park schedule's "purchases"); the crowd model uses the Multi Pass price
   relative to nearby days as one small input. */
function llDays(park) {   // "YYYY-MM-DD" -> { multi, premier, single: {name: price}, sold, singles } for today and later
  const out = {}, today = dateKey(new Date());
  Object.keys(sched).forEach(k => {
    if (!k.startsWith(park.id + "|") || !sched[k].days) return;
    Object.entries(sched[k].days).forEach(([date, list]) => {
      if (date < today) return;
      list.forEach(e => (e.purchases || []).forEach(x => {
        const amt = x && x.price && typeof x.price.amount === "number" ? x.price.amount / 100 : null;
        if (amt === null || !x.name) return;
        const o = out[date] = out[date] || { single: {}, sold: 0, singles: 0 };
        if (/multi pass/i.test(x.name)) o.multi = amt;
        else if (/premier/i.test(x.name)) o.premier = amt;
        else if (x.type === "ATTRACTION" && !(x.name in o.single)) { o.single[x.name] = amt; o.singles++; if (x.available === false) o.sold++; }
      }));
    });
  });
  return out;
}
// Level 1-10 -> one of five colour steps (shared with the old pill colours .hci0-.hci4)
const lvBand = l => l <= 2 ? 0 : l <= 4 ? 1 : l <= 6 ? 2 : l <= 8 ? 3 : 4;
function levelChip(level, word, cls) {
  const s = el("span", "crowd-lvl lv-" + lvBand(level) + (cls ? " " + cls : ""));
  s.appendChild(el("b", "lvl-num", String(level)));
  if (word) s.appendChild(el("span", "lvl-word", word));
  s.setAttribute("aria-label", `Crowd level ${level} of 10${word ? ", " + word.toLowerCase() : ""}`);
  return s;
}
// Small crowd pill for a park ("Crowd 6"), today's forecast (live-corrected while the park is open), or a given date.
function crowdPill(park, ds) {
  const today = dateKey(new Date());
  ds = ds || today;
  const s = schedFor(park, ds);
  if (!s) return null;                                  // hours not loaded yet (the level depends on them), or closed
  const c = ds === today ? crowdToday(park) : crowdForecast(park, ds);
  const pill = el("span", "hci hci" + lvBand(c.level) + " crowd-pill", `Crowd ${c.level}`);
  pill.title = `Crowd level ${c.level} of 10: ${c.word.toLowerCase()}${ds === today ? (c.live ? " (tuned to today’s waits)" : " (forecast)") : ""}`;
  pill.setAttribute("aria-label", pill.title);
  pill.setAttribute("role", "img");
  return pill;
}
const hoursLine = s => s ? `${MC.crowd.util.fmtHour(s.open)}–${MC.crowd.util.fmtHour(s.close)}` : "";
function dayBadges(park, ds, fc) {   // party / Early Entry / short hours / Extended Evening
  const out = [], h = fc.hours || {};
  if (h.party) out.push(["party", "Party night"]);
  if (h.earlyEntry) out.push(["ee", "Early Entry"]);
  if (h.extEvening) out.push(["ext", "Extended Evening"]);
  if (h.earlyClose && !h.party) out.push(["short", "Short hours"]);
  return out;
}
function badgeList(badges) {
  const ul = el("ul", "day-badges");
  badges.forEach(([k, t]) => ul.appendChild(el("li", "day-badge b-" + k, t)));
  return ul;
}
// The park page's crowd card: today's level, why, the live correction and the next seven days.
function crowdCard(park) {
  const box = el("section", "crowd-card"); box.setAttribute("aria-label", `Crowd forecast for ${park.name}`);
  const today = dateKey(new Date()), s = schedFor(park, today);
  if (s === undefined) { box.appendChild(el("h2", "", "Crowd forecast")); box.appendChild(el("p", "cc-sub", "Loading park hours…")); return box; }
  const c = crowdToday(park), fc = c.fc;
  const top = el("div", "cc-top");
  const dial = el("div", "crowd-dial lv-" + lvBand(c.level)); dial.appendChild(el("b", "", String(c.level))); dial.appendChild(el("small", "", "of 10"));
  dial.setAttribute("aria-hidden", "true");
  const t = el("div", "cc-text");
  t.appendChild(el("h2", "", "Crowd forecast"));
  t.appendChild(el("div", "cc-word", s ? `${c.word} today` : `Closed today · ${c.word.toLowerCase()} forecast`));
  if (c.liveText) t.appendChild(el("div", "cc-live", c.liveText + " so far"));
  t.appendChild(el("div", "cc-conf conf-" + c.conf.word.toLowerCase(), `Confidence: ${c.conf.word}`));
  top.append(dial, t); box.appendChild(top);
  const reasons = el("ul", "cc-reasons");
  fc.reasons.forEach(r => { const li = el("li", "reason " + (r.effectPct > 0 ? "up" : "down")); li.appendChild(el("span", "", r.text)); li.appendChild(el("small", "eff", r.effectPct > 0 ? " · busier" : " · quieter")); reasons.appendChild(li); });
  if (s) { const b = dayBadges(park, today, fc); if (b.length) box.appendChild(badgeList(b)); }
  if (fc.reasons.length) box.appendChild(reasons);
  // next seven days
  const wk = el("div", "cc-week"); wk.setAttribute("aria-label", "The next seven days");
  for (let i = 1; i <= 7; i++) {
    const ds = addDays(today, i), f = crowdForecast(park, ds), sd = schedFor(park, ds);
    const a = el("a", "cc-day lv-" + lvBand(f.level)); a.href = "#calendar";
    a.appendChild(el("span", "d", f.dow)); a.appendChild(el("b", "", sd === null ? "–" : String(f.level)));
    a.setAttribute("aria-label", `${longDate(ds)}: ${sd === null ? "closed or no hours yet" : "level " + f.level + ", " + f.word.toLowerCase()}`);
    wk.appendChild(a);
  }
  box.appendChild(wk);
  const links = el("div", "cc-links");
  const go = el("a", "cc-go", "Should I go? →"); go.href = "#go";
  const cal = el("a", "cc-cal", "Crowd calendar →"); cal.href = "#calendar";
  links.append(go, cal); box.appendChild(links);
  if (feedStale(park)) box.appendChild(el("p", "today-warn", `⚠️ Live data hasn’t changed in ${durText(feedAgeMin(park))}, so the live correction is paused.`));
  return box;
}
// "Best park today" (or right now / tomorrow): MC.crowd.bestPark over the four parks with hours left, party early
// closes, the weather for the rest of each park's day, headliners down and the live correction.
function bestParkCard() {
  const box = el("section", "best-park"); box.setAttribute("aria-label", "Best park");
  const r = bestParkNow();
  if (!r.bp || !r.bp.pick) {
    box.appendChild(el("div", "bp-eyebrow", "Best park today"));
    box.appendChild(el("p", "bp-sub", PARKS.some(p => schedFor(p, dateKey(new Date())) === undefined) ? "Loading park hours…" : (r.bp && r.bp.headline) || "No park hours are posted for this day yet."));
    return box;
  }
  const bp = r.bp, park = parkByKey(bp.pick), s = schedFor(park, r.ds);
  const open = !r.planning && parkOpenNow(park);
  box.appendChild(el("div", "bp-eyebrow", r.planning ? `Best park tomorrow · ${longDate(r.ds)}` : open || PARKS.some(p => parkOpenNow(p)) ? "Best park right now" : "Best park today"));
  const h = el("h2", "bp-name"), a = el("a", "", park.name); a.href = "#" + park.slug; h.appendChild(a); box.appendChild(h);
  const row = r.planning ? null : crowdToday(park), fc = r.planning ? crowdForecast(park, r.ds) : row.fc;
  const lv = row ? row.level : fc.level, word = row ? row.word : fc.word;
  const meta = el("div", "bp-meta");
  meta.appendChild(levelChip(lv, word));
  meta.appendChild(el("span", "bp-hours", (s ? hoursLine(s) : "") + (!r.planning && s && Date.now() < s.closeMs ? ` · ${durText(Math.max(0, Math.round((s.closeMs - Math.max(Date.now(), s.openMs)) / 60e3)))} of park time left` : "")));
  box.appendChild(meta);
  const ul = el("ul", "bp-reasons");
  bp.reasons.slice(0, 3).forEach(t => ul.appendChild(el("li", "", t)));
  if (bp.reasons.length) box.appendChild(ul);
  const ol = el("ol", "bp-ranking"); ol.setAttribute("aria-label", "All parks, best first");
  bp.ranking.forEach(x => {
    const p = parkByKey(x.park), li = el("li", "bp-rank-row" + (x.park === bp.pick ? " bp-pick" : "")), aa = el("a"); aa.href = "#" + p.slug;
    aa.appendChild(el("span", "bp-r-name", p.name));
    aa.appendChild(levelChip(x.level, null, "small"));
    aa.appendChild(el("span", "bp-r-meta", x.hoursLeft > 0 ? `~${Math.round(x.minutes)} min avg wait · ${x.hoursLeft} h left` : "closed for the day"));
    li.appendChild(aa); ol.appendChild(li);
  });
  box.appendChild(ol);
  const go = el("a", "bp-go", "Should I go? →"); go.href = "#go"; box.appendChild(go);
  return box;
}
// Main page: crowds today for each park (level, word, live correction, hours).
function crowdSection() {
  const box = el("section", "crowd-today"); box.setAttribute("aria-label", "Crowds today");
  box.appendChild(el("h2", "", "Crowds today"));
  const today = dateKey(new Date());
  box.appendChild(el("p", "ct-sub", "Crowd level 1–10 for each park, compared with its own usual days. While a park is open it is tuned to the waits seen so far today."));
  const ul = el("ul", "ct-rows");
  PARKS.forEach(p => {
    const s = schedFor(p, today), li = el("li", "ct-row"), a = el("a"); a.href = "#" + p.slug;
    a.appendChild(el("span", "ct-name", p.name));
    if (s === undefined) { a.appendChild(el("span", "ct-meta", "Loading hours…")); li.appendChild(a); ul.appendChild(li); return; }
    if (s === null) { a.appendChild(el("span", "ct-meta", "Closed today")); li.appendChild(a); ul.appendChild(li); return; }
    const c = crowdToday(p); li.classList.add("lv-" + lvBand(c.level));
    a.appendChild(levelChip(c.level, c.word));
    const bits = [hoursLine(s)], b = dayBadges(p, today, c.fc).map(x => x[1].toLowerCase());
    if (b.length) bits.push(b.join(", "));
    if (Date.now() >= s.closeMs) bits.push("closed for the day");
    a.appendChild(el("span", "ct-meta", bits.join(" · ")));
    if (c.liveText) a.appendChild(el("span", "ct-live", c.liveText));
    else if (c.fc.reasons[0]) a.appendChild(el("span", "ct-why", c.fc.reasons[0].text));
    li.appendChild(a); ul.appendChild(li);
  });
  box.appendChild(ul);
  const cal = el("a", "ct-cal", "Crowd calendar: this week and beyond →"); cal.href = "#calendar"; box.appendChild(cal);
  return box;
}
function renderGlance() {
  if (!isGlance()) return;
  const out = $("out");
  out.innerHTML = "";
  const hero = $("bestPark"); hero.innerHTML = ""; hero.appendChild(bestParkCard());   // leads the page, above hours and weather
  if (failedBanner(out)) return;
  out.appendChild(crowdSection());
  out.appendChild(el("h2", "eyebrow", "Parks right now"));
  const g = el("div", "grid");
  PARKS.forEach(p => g.appendChild(parkCard(p)));
  out.appendChild(g);
}

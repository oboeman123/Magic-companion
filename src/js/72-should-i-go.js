/* ---------- Should I go? (for locals) ----------
   Go score 0-100 = 60% how empty the park is (100 minus the crowd index) + 40% comfort (0-10 score x 10).
   Storms and rain cap the verdict, and a park with under 2 hours left loses a few points. */
const GO_BANDS = [[70, "Go!", 0], [55, "Good day to go", 1], [40, "Maybe, if you’re flexible", 2], [0, "Skip it today", 3]];
const goBand = v => GO_BANDS.find(b => v >= b[0]);
function parkClock(p, now) {   // is the park inside its posted hours, and how long until close
  const today = dateKey(new Date()), rec = monthRec(p.id, today);
  if (!rec || !rec.days) return null;
  const h = hoursFor(rec.days[today]);
  if (!h.op) return { open: false, none: true };
  const o = new Date(h.op.openingTime).getTime(), c = new Date(h.op.closingTime).getTime();
  return { open: now >= o && now < c, before: now < o, after: now >= c, mins: Math.round((c - now) / 60000), opens: o, closes: c };
}
// Plain-language recommendations only: scores, prices and counts live on the park pages.
const GO_ICON = ["👍", "🙂", "🤔", "✋"];
function renderGo() {
  const out = $("out"); out.innerHTML = "";
  const page = makeFeaturePage("FOR LOCALS", "Should I go?", "Today’s call for each park, from live crowds, Lightning Lane demand and the weather.");
  out.appendChild(page);
  if (!PARKS.some(p => data[p.id])) { page.appendChild(el("div", "msg", "Loading…")); return; }
  const now = Date.now(), c = wx ? comfort(wx) : null, storm = wx && wx.code >= 95, wet = wx && (wx.rain > 0 || RAIN_CODES.includes(wx.code));
  const weatherLine = c ? `Weather: ${comfortLabel(c.score).toLowerCase()}${wx ? `, feels like ${Math.round(wx.feels)}°F` : ""}${c.sun >= 0.5 ? ", strong sun (shade is more comfortable)" : ""}.` : "";
  const rows = PARKS.map(p => {
    const cr = parkCrowdNow(p, now), clk = parkClock(p, now);
    if (!cr) return { p, clk };
    let score = 0.6 * (100 - cr.score) + (c ? 0.4 * c.score * 10 : 0.4 * 70);
    const b = crowdBand(cr.score), worst = Object.keys(cr.parts).sort((x, z) => cr.parts[z] - cr.parts[x])[0];
    const why = [cr.score < 25 ? "Light crowds right now." : cr.score < 45 ? "Moderate crowds right now."
      : `${cr.score < 62 ? "Getting busy" : b[1]} right now, ${({ rides: "mostly from long ride waits", ll: "with Lightning Lanes filling up", dine: "including long waits for walk-up tables" })[worst] || "across the park"}.`];
    if (clk && clk.before) why.push(`Opens at ${parkTime(new Date(clk.opens))}.`);
    if (clk && clk.open && clk.mins < 120) { score -= 5; why.push(`Closes in ${durText(clk.mins)}.`); }
    if (storm) { score = Math.min(score, 35); why.push("Thunderstorms nearby: outdoor rides may pause."); }
    else if (wet) { score = Math.min(score, 50); why.push("It’s raining. Bring a poncho or wait it out."); }
    const ll = llToday(p);
    if (ll && ll.multi && ll.multi.available && cr.score >= 62) why.push("Lightning Lane Multi Pass could save you real time today.");
    else if (ll && ll.multi && !ll.multi.available) why.push("Lightning Lane Multi Pass is sold out.");
    if (data[p.id].rides.filter(r => r.status === "DOWN").length >= 3) why.push("Several rides are down right now.");
    if (feedStale(p)) why.push("Live data may be out of date.");
    return { p, cr, clk, score: Math.round(Math.max(0, Math.min(100, score))), why };
  });
  const verdict = (g, title, lines) => {
    const v = el("section", "go-verdict go-g" + g), t = el("div");
    v.appendChild(el("div", "gs", GO_ICON[g])); v.lastChild.setAttribute("aria-hidden", "true");
    t.appendChild(el("h2", "", title)); lines.filter(Boolean).forEach(x => t.appendChild(el("p", "", x)));
    v.appendChild(t); return v;
  };
  const parkRow = (p, g, word, lines, link) => {
    const li = el("div", "go-row go-g" + g), tt = el("div", "t"), w = el("span", "", word);
    w.style.color = "var(--c)"; tt.append(el("span", "", p.name), w); li.appendChild(tt);
    if (lines.length) { const wy = el("div", "go-why"); lines.forEach(x => wy.appendChild(el("div", "", x))); li.appendChild(wy); }
    if (link) { const a = el("a", "rp-back", "See " + p.name); a.href = "#" + p.slug; a.style.marginTop = "8px"; li.appendChild(a); }
    return li;
  };
  const live = rows.filter(r => r.cr).sort((x, z) => z.score - x.score);
  if (live.length) {
    const best = live[0], b = goBand(best.score);
    page.appendChild(verdict(b[2], b[1], [live.length > 1 ? `Best bet right now: ${best.p.name}.` : `${best.p.name} is the one open right now.`, weatherLine, c && c.score < 6.5 ? headsUp(wx) : ""]));
    const list = el("div", "go-list");
    live.forEach(r => { const bb = goBand(r.score); list.appendChild(parkRow(r.p, bb[2], bb[1].replace(", if you’re flexible", ""), r.why, true)); });
    page.appendChild(list);
    const closed = rows.filter(r => !r.cr && r.clk && (r.clk.after || r.clk.none));
    if (closed.length) page.appendChild(el("p", "note", "Closed for the day: " + closed.map(r => r.p.name).join(", ") + "."));
  } else {
    const fg = v => v < 0.2 ? 0 : v < 0.45 ? 1 : v < 0.75 ? 2 : 3;
    const fcs = rows.filter(r => !(r.clk && (r.clk.after || r.clk.none))).map(r => ({ ...r, fc: llPriceDemand(r.p, dateKey(new Date(now))) }))
      .filter(r => r.fc).sort((x, z) => x.fc.score - z.fc.score);
    if (fcs.length) {   // before opening: Disney's Lightning Lane demand is the forecast
      page.appendChild(verdict(fg(fcs[0].fc.score), `${fcs[0].p.name} looks ${demandWord(fcs[0].fc.score)} today`,
        ["A forecast until the parks open. Live crowds take over once rides open.", weatherLine]));
      const list = el("div", "go-list");
      fcs.forEach(r => list.appendChild(parkRow(r.p, fg(r.fc.score), demandWord(r.fc.score).replace("one of the busiest days ahead", "very busy"),
        r.clk && r.clk.before ? [`Opens at ${parkTime(new Date(r.clk.opens))}.`] : [], false)));
      page.appendChild(list);
    } else {
      const dayOver = rows.some(r => r.clk && (r.clk.after || r.clk.none));
      page.appendChild(verdict(2, dayOver ? "The parks are closed for the day" : "The parks are closed right now",
        [dayOver ? "Check back tomorrow, or pick one of the quieter days below." : "Check back once rides open.", weatherLine]));
    }
  }
  goAhead(page);
  page.appendChild(el("p", "note", "Recommendations weigh live crowds, Lightning Lane demand and the weather right now, so check again before you leave."));
}
// "Quieter days ahead": the three calmest days in the next two weeks for each park (from Lightning Lane demand).
const shortDayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const shortDay = key => shortDayFmt.format(new Date(key + "T12:00:00Z"));
let goAheadAsked = false;
function goAhead(page) {
  const today = dateKey(new Date()), end = addDays(today, 14);
  if (!goAheadAsked && end.slice(0, 7) !== today.slice(0, 7)) {   // the next two weeks run into next month: fetch it once
    goAheadAsked = true;
    ensureMonths([end]).then(() => { if (isGo()) renderGo(); });
  }
  const box = featurePanel("Quieter days ahead", "The calmest days in the next two weeks.");
  let any = false;
  PARKS.forEach(p => {
    const days = [];
    for (let i = 1; i <= 14; i++) { const k = addDays(today, i), f = llPriceDemand(p, k); if (f) days.push({ k, f }); }
    if (days.length < 5) return;
    any = true;
    const best = days.slice().sort((x, z) => x.f.score - z.f.score || x.k.localeCompare(z.k)).slice(0, 3).sort((x, z) => x.k.localeCompare(z.k));
    const row = el("div", "today-row");
    row.append(el("span", "", p.name), el("b", "avail", best.map(x => shortDay(x.k)).join(" · ")));
    box.appendChild(row);
  });
  if (any) page.appendChild(box);
}


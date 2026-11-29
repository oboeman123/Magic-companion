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
// Level 1-10 -> one of five colour steps (.lv-0 .. .lv-4 in the stylesheet)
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
  const pill = el("span", "crowd-pill lv-" + lvBand(c.level), `Crowd ${c.level}`);
  pill.title = `Crowd level ${c.level} of 10: ${c.word.toLowerCase()}${ds === today ? (c.live ? " (tuned to today’s waits)" : " (forecast)") : ""}`;
  pill.setAttribute("aria-label", pill.title);
  pill.setAttribute("role", "img");
  return pill;
}
const hoursLine = s => s ? `${MC.crowd.util.fmtHour(s.open)}–${MC.crowd.util.fmtHour(s.close)}` : "";
const durShort = m => m >= 60 ? `${Math.floor(m / 60)}h ${pad2(m % 60)}m` : `${m}m`;
// Where a park is in its day: opens later / open (closing countdown) / closed.
function parkStatus(s) {
  const now = Date.now();
  if (!s) return { text: "Closed today", cls: "closed" };
  if (now < s.openMs) return { text: `Opens ${MC.crowd.util.fmtHour(s.open)}`, cls: "later" };
  if (now < s.closeMs) { const m = Math.round((s.closeMs - now) / 60e3); return { text: m <= 90 ? `Closes in ${durShort(m)}` : `Open · ${durShort(m)} left`, cls: m <= 90 ? "closing" : "open" }; }
  return { text: "Closed for the day", cls: "closed" };
}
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
const parkCode = p => el("span", "pk-code pk-" + p.key, p.code);
// The park page's header: today's crowd level (live-tuned while open), hours, the next seven days and why.
function crowdCard(park, d) {
  const box = el("section", "park-hero crowd-card"); box.setAttribute("aria-label", `Crowd forecast for ${park.name}`);
  const today = dateKey(new Date()), s = schedFor(park, today);
  if (s === undefined) { box.classList.add("is-loading"); box.appendChild(el("p", "cc-sub", "Loading park hours…")); return box; }
  const c = crowdToday(park), fc = c.fc, openNow = parkOpenNow(park);
  const top = el("div", "cc-top");
  const dial = el("div", "crowd-dial lv-" + lvBand(c.level)); dial.style.setProperty("--pct", c.level * 10);
  dial.appendChild(el("b", "", String(c.level))); dial.appendChild(el("small", "", "of 10"));
  dial.setAttribute("aria-hidden", "true");
  const t = el("div", "cc-text");
  t.appendChild(el("div", "cc-eyebrow", s ? (openNow ? "Crowd right now" : "Crowd today") : "Closed today"));
  t.appendChild(el("div", "cc-word", s ? c.word : `${c.word} forecast`));
  const st = parkStatus(s), sub = el("div", "cc-sub");
  if (s) sub.appendChild(el("span", "tag " + (c.live ? "live" : "fc"), c.live ? "Live" : "Forecast"));
  sub.appendChild(el("span", "cc-hours", s ? `${hoursLine(s)} · ${st.text}` : st.text));
  t.appendChild(sub);
  t.setAttribute("aria-label", `Crowd level ${c.level} of 10, ${c.word.toLowerCase()}. ${s ? hoursLine(s) + ". " + st.text : "Closed today"}.`);
  top.append(dial, t); box.appendChild(top);
  if (c.liveText) box.appendChild(el("p", "cc-live", c.liveText + " so far today."));
  if (s) { const b = dayBadges(park, today, fc); if (b.length) box.appendChild(badgeList(b)); }
  // next seven days
  const wk = el("div", "cc-week"); wk.setAttribute("aria-label", "The next seven days");
  for (let i = 1; i <= 7; i++) {
    const ds = addDays(today, i), f = crowdForecast(park, ds), sd = schedFor(park, ds);
    const a = el("a", "cc-day lv-" + lvBand(f.level) + (sd === null ? " closed" : "")); a.href = "#calendar";
    a.appendChild(el("span", "d", f.dow.slice(0, 2)));
    a.appendChild(el("b", "", sd === null ? "–" : String(f.level)));
    a.setAttribute("aria-label", `${longDate(ds)}: ${sd === null ? "closed or no hours yet" : "level " + f.level + ", " + f.word.toLowerCase()}`);
    wk.appendChild(a);
  }
  box.appendChild(wk);
  // why (folded away: the reasons, the confidence and the links)
  const why = el("details", "cc-why"), sm = el("summary");
  sm.appendChild(el("span", "", "Why this forecast"));
  sm.appendChild(el("span", "cc-conf conf-" + c.conf.word.toLowerCase(), `${c.conf.word} confidence`));
  why.appendChild(sm);
  if (fc.reasons.length) {
    const reasons = el("ul", "cc-reasons");
    fc.reasons.forEach(r => { const li = el("li", "reason " + (r.effectPct > 0 ? "up" : "down")); li.appendChild(el("span", "", r.text)); li.appendChild(el("small", "eff", r.effectPct > 0 ? " · busier" : " · quieter")); reasons.appendChild(li); });
    why.appendChild(reasons);
  } else why.appendChild(el("p", "note", "Nothing unusual: a typical day for this time of year."));
  why.appendChild(el("p", "note", c.conf.note));
  const links = el("div", "cc-links");
  const go = el("a", "more-link", "Should I go?"); go.href = "#go"; go.appendChild(icon("chev"));
  const cal = el("a", "more-link", "Crowd calendar"); cal.href = "#calendar"; cal.appendChild(icon("chev"));
  links.append(go, cal); why.appendChild(links);
  box.appendChild(why);
  if (feedStale(park)) { const w = el("p", "today-warn"); w.appendChild(icon("alert")); w.appendChild(el("span", "", `Live data hasn’t changed in ${durText(feedAgeMin(park))}, so the live correction is paused.`)); box.appendChild(w); }
  return box;
}
// "Best park today" (or right now / tomorrow): MC.crowd.bestPark over the four parks with hours left, party early
// closes, the weather for the rest of each park's day, headliners down and the live correction. The verdict leads.
function bestParkCard() {
  const box = el("section", "best-park"); box.setAttribute("aria-label", "Best park");
  const glow = el("div", "bp-glow"); glow.setAttribute("aria-hidden", "true"); box.appendChild(glow);
  const r = bestParkNow();
  const eyebrow = text => { const e = el("div", "bp-eyebrow"); e.appendChild(icon("star")); e.appendChild(document.createTextNode(text)); return e; };
  if (!r.bp || !r.bp.pick) {
    box.classList.add("is-empty");
    box.appendChild(eyebrow("Best park today"));
    const today = dateKey(new Date()), loadingHours = PARKS.some(p => schedFor(p, today) === undefined);
    const failed = loadingHours && PARKS.every(p => { const m = monthRec(p.id, today); return m && !m.days && m.err && !m.busy; });
    box.appendChild(el("h2", "bp-name", failed ? "Can’t reach the parks" : loadingHours ? "Checking the parks…" : "No pick yet"));
    box.appendChild(el("p", "bp-sub", failed ? "Park hours didn’t load. Check your connection; it tries again on every refresh." : loadingHours ? "Loading today’s park hours." : (r.bp && r.bp.headline) || "No park hours are posted for this day yet."));
    return box;
  }
  const bp = r.bp, park = parkByKey(bp.pick), s = schedFor(park, r.ds);
  box.style.setProperty("--pk", `var(--${park.key})`);
  box.appendChild(eyebrow(r.planning ? `Best park tomorrow · ${shortDay(r.ds)}` : PARKS.some(p => parkOpenNow(p)) ? "Best park right now" : "Best park today"));
  const h = el("h2", "bp-name"), a = el("a", "", park.name); a.href = "#" + park.slug; h.appendChild(a); box.appendChild(h);
  const row = r.planning ? null : crowdToday(park), fc = r.planning ? crowdForecast(park, r.ds) : row.fc;
  const lv = row ? row.level : fc.level, word = row ? row.word : fc.word;
  const meta = el("div", "bp-meta");
  meta.appendChild(levelChip(lv, word));
  const left = !r.planning && s && Date.now() < s.closeMs ? Math.max(0, Math.round((s.closeMs - Math.max(Date.now(), s.openMs)) / 60e3)) : null;
  meta.appendChild(iconText("clock", left != null ? (Date.now() < s.openMs ? `${hoursLine(s)}` : `${durShort(left)} left · closes ${MC.crowd.util.fmtHour(s.close)}`) : hoursLine(s), "bp-hours"));
  box.appendChild(meta);
  if (bp.reasons.length) {
    const ul = el("ul", "bp-reasons");
    bp.reasons.slice(0, 2).forEach(t => { const li = el("li"); li.appendChild(icon("check")); li.appendChild(el("span", "", t)); ul.appendChild(li); });
    box.appendChild(ul);
  }
  const next = bp.ranking.filter(x => x.park !== bp.pick && x.hoursLeft > 0).slice(0, 2).map(x => parkByKey(x.park).name);
  if (next.length) box.appendChild(el("p", "bp-next", `Next best: ${next.join(", then ")}`));
  const acts = el("div", "bp-actions");
  const o = el("a", "btn", "View park"); o.setAttribute("aria-label", `View ${park.name}`); o.href = "#" + park.slug; o.appendChild(icon("chev"));
  const g = el("a", "btn quiet", "Should I go?"); g.href = "#go";
  acts.append(o, g); box.appendChild(acts);
  return box;
}

/* ----- Today: ride-now picks, closures, tonight ----- */
// Popular rides worth riding now: popularity, the wait, and how it compares with this ride's usual wait at this hour.
function rideNowPicks(limit) {
  const all = [];
  PARKS.forEach(p => {
    const d = data[p.id]; if (!d || !d.rides.length || !parkOpenNow(p)) return;
    d.rides.filter(r => r.rank && open(r) && r.wait !== null).forEach(r => {
      const vu = rideVsUsual(p, r);
      all.push({ p, r, vu, score: popPoints(r.rank) - r.wait + (vu ? Math.max(-20, Math.min(20, -vu.delta)) : 0) });
    });
  });
  all.sort((a, b) => b.score - a.score);
  const per = {}, out = [];
  for (const x of all) {
    if ((per[x.p.key] || 0) >= 2) continue;
    per[x.p.key] = (per[x.p.key] || 0) + 1; out.push(x);
    if (out.length >= limit) break;
  }
  return out;
}
function rideNowSection() {
  const sec = el("section", "ride-now-sec");
  sec.appendChild(secHead("Ride now", null, null, "Popular rides with a good wait right now"));
  const anyOpen = PARKS.some(p => parkOpenNow(p)), haveData = PARKS.some(p => data[p.id] && data[p.id].rides.length);
  if (!haveData) { sec.appendChild(el("div", "skel", "")).style.height = "186px"; return sec; }
  const picks = anyOpen ? rideNowPicks(5) : [];
  if (!picks.length) {
    const nxt = PARKS.map(p => ({ p, s: schedFor(p, dateKey(new Date())) })).filter(x => x.s && Date.now() < x.s.openMs).sort((a, b) => a.s.openMs - b.s.openMs)[0];
    sec.appendChild(msgBox(anyOpen ? "No popular rides are posting waits right now." : nxt ? `Parks open soon: ${nxt.p.name} at ${MC.crowd.util.fmtHour(nxt.s.open)}. Picks show up once waits are posted.` : "The parks are closed for the day. Picks show up here once tomorrow’s waits are posted."));
    return sec;
  }
  const ul = el("ul", "list");
  picks.forEach(({ p, r, vu }) => {
    const li = el("li"), b = el("button", "row"); b.type = "button";
    b.setAttribute("aria-label", `${r.name}, ${p.name}: ${r.wait} minute wait${vu && vu.delta <= -5 ? `, ${-vu.delta} minutes shorter than usual` : ""}. Waits by hour`);
    b.addEventListener("click", () => openRide(p, r, b));
    b.appendChild(waitPill(r.wait));
    const bits = [parkCode(p)];
    if (r.wait <= 5) bits.push(el("span", "vs-usual better", "Walk-on"));
    else if (vu && vu.delta <= -5) bits.push(el("span", "vs-usual better", `${-vu.delta} min under usual`));
    else if (vu && vu.delta >= 5) bits.push(el("span", "", "Best trade-off now"));
    const ls = llShort(r); if (ls) bits.push(iconText("bolt", ls, "ll-tag"));
    b.appendChild(rowBody(r.name, bits));
    b.appendChild(rowChev());
    li.appendChild(b); ul.appendChild(li);
  });
  sec.appendChild(ul);
  return sec;
}
// Rides down right now (headliners first) and rides that came back today.
function closuresSection() {
  const down = [], today = dateKey(new Date());
  PARKS.forEach(p => { const d = data[p.id]; if (d) d.rides.filter(r => r.status === "DOWN").forEach(r => down.push({ p, r })); });
  down.sort((a, b) => (a.r.rank || 99) - (b.r.rank || 99));
  const back = downLog.date === today ? downLog.back.slice(0, 3) : [];
  if (!down.length && !back.length) return null;
  const sec = el("section", "closures-sec");
  sec.appendChild(secHead("Ride closures", null, null, down.length ? "Tap the bell to hear when one reopens" : ""));
  const ul = el("ul", "list");
  down.slice(0, 6).forEach(({ p, r }) => {
    const li = el("li"), b = el("button", "row"); b.type = "button";
    b.addEventListener("click", () => openRide(p, r, b));
    b.appendChild(textPill("Down", "down"));
    const s = downSince(r);
    b.appendChild(rowBody(r.name, [parkCode(p), s ? `Since ${parkTime(new Date(s))} · ${durText(minsAgo(s))}` : "Temporarily down"]));
    b.appendChild(el("span"));
    li.append(b, watchBtn(p, r, "watch-btn icon-only row-act"));
    ul.appendChild(li);
  });
  back.forEach(x => {
    const p = PARKS.find(q => q.id === x.park); if (!p) return;
    const li = el("li"), row = el("div", "row");
    const pill = el("span", "wpill up"); pill.appendChild(icon("check")); row.appendChild(pill);
    row.appendChild(rowBody(x.name, [parkCode(p), `Back up ${parkTime(new Date(x.at))} · was down ${durText(Math.max(1, Math.round((x.at - x.since) / 60e3)))}`]));
    row.appendChild(el("span"));
    li.appendChild(row); ul.appendChild(li);
  });
  sec.appendChild(ul);
  if (down.length > 6) sec.appendChild(el("p", "note sec-foot", `And ${down.length - 6} more. Each park’s page lists them all.`));
  return sec;
}
// Fireworks and parades still to come today, across the parks.
function tonightSection() {
  const now = Date.now(), items = [];
  PARKS.forEach(p => { const d = data[p.id]; if (d) d.shows.filter(s => s.kind !== "show").forEach(s => s.times.forEach(t => { const ms = Date.parse(t); if (ms > now - 5 * 60e3 && dateKey(new Date(ms)) === dateKey(new Date())) items.push({ p, s, ms }); })); });
  if (!items.length) return null;
  items.sort((a, b) => a.ms - b.ms);
  const sec = el("section", "tonight-sec");
  sec.appendChild(secHead("Still to come today", "All shows", "#shows"));
  const ul = el("ul", "list");
  items.slice(0, 5).forEach(({ p, s, ms }) => {
    const li = el("li"), row = el("div", "row");
    const t = fmtHM(hmOf(new Date(ms)));
    const pill = el("span", "wpill time k-" + s.kind); pill.appendChild(document.createTextNode(t.n)); pill.appendChild(el("small", "", t.u));
    row.appendChild(pill);
    row.appendChild(rowBody(s.name, [parkCode(p), KIND[s.kind], ms - now < 60 * 60e3 && ms > now ? `in ${Math.round((ms - now) / 60e3)} min` : ""]));
    row.appendChild(el("span"));
    li.appendChild(row); ul.appendChild(li);
  });
  sec.appendChild(ul);
  return sec;
}
function renderGlance() {
  if (!isGlance()) return;
  const hero = $("bestPark"); hero.innerHTML = ""; hero.appendChild(bestParkCard());   // the verdict leads the page
  renderHours();
  const out = $("out");
  out.innerHTML = "";
  if (failedBanner(out)) return;
  out.appendChild(rideNowSection());
  const cl = closuresSection(); if (cl) out.appendChild(cl);
  const tn = tonightSection(); if (tn) out.appendChild(tn);
  out.appendChild(sourceLine({ crowd: true }));
}

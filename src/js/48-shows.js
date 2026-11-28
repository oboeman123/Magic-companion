/* ---------- shows, parades and fireworks ---------- */
const isShows = () => location.hash === "#shows";
const sv = { sel: "", y: 0, m: 0 };     // selected date key and the month on display
function initShows() {
  const t = dateKey(new Date());
  sv.sel = t; sv.y = +t.slice(0, 4); sv.m = +t.slice(5, 7) - 1;
}

// What do we know about a date? "recorded" is posted by the park (or saved from an earlier visit),
// "estimate" copies today's posted schedule onto an upcoming date, "none" means nothing to show.
function dayShows(key) {
  const today = dateKey(new Date());
  const flat = rec => {
    const out = [];
    PARKS.forEach(p => {
      const pk = rec && rec[p.id];
      if (!pk) return;
      Object.keys(pk).forEach(n => pk[n].forEach(t => out.push({ park: p, name: n, kind: showKind(n), hm: t })));
    });
    return out;
  };
  const items = flat(showLog[key]);
  if (items.length) return { source: "recorded", items };
  const ahead = dayDiff(today, key);
  if (ahead > 0 && ahead <= 30 && showLog[today]) {
    const est = flat(showLog[today]).filter(it => {
      const rec = monthRec(it.park.id, key), es = rec && rec.days && rec.days[key];
      return !(es && es.length && !es.some(e => e.type === "OPERATING"));   // skip parks that are closed that day
    });
    if (est.length) return { source: "estimate", items: est };
  }
  return { source: "none", items: [] };
}

let calOpen = false;       // phones: is the full month grid expanded?
function pick(key) {
  sv.sel = key; sv.y = +key.slice(0, 4); sv.m = +key.slice(5, 7) - 1;
  calOpen = false;
  renderShows();
}
function renderCal() {
  const box = $("cal"), today = dateKey(new Date());
  const hadFocus = document.activeElement && box.contains(document.activeElement) ? document.activeElement.id : "";
  box.innerHTML = "";
  box.classList.toggle("closed", !calOpen);

  // compact bar: previous day, current date (tap for the month), next day
  const bar = el("div", "cal-bar");
  const step = (id, label, sym, n) => {
    const b = el("button", "cal-nav", sym);
    b.type = "button"; b.id = id; b.setAttribute("aria-label", label);
    b.onclick = () => pick(addDays(sv.sel, n));
    return b;
  };
  bar.appendChild(step("calPD", "Previous day", "‹", -1));
  const tg = el("button", "cal-toggle");
  tg.type = "button"; tg.id = "calT";
  tg.setAttribute("aria-expanded", String(calOpen)); tg.setAttribute("aria-controls", "calBody");
  tg.appendChild(el("span", "", new Date(utcMs(sv.sel)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })));
  tg.appendChild(el("span", "tgl", calOpen ? "Hide calendar" : "Open calendar"));
  tg.onclick = () => { calOpen = !calOpen; renderCal(); };
  bar.appendChild(tg);
  bar.appendChild(step("calND", "Next day", "›", 1));
  box.appendChild(bar);

  const body = el("div", "cal-body");
  body.id = "calBody";
  const head = el("div", "cal-head");
  const nav = (id, label, sym, stepM) => {
    const b = el("button", "cal-nav", sym);
    b.type = "button"; b.id = id; b.setAttribute("aria-label", label);
    b.onclick = () => { sv.m += stepM; if (sv.m < 0) { sv.m = 11; sv.y--; } if (sv.m > 11) { sv.m = 0; sv.y++; } renderCal(); ensureMonths([`${sv.y}-${pad2(sv.m + 1)}-01`]); };
    return b;
  };
  head.appendChild(nav("calPrev", "Previous month", "‹", -1));
  head.appendChild(el("h2", "", new Date(Date.UTC(sv.y, sv.m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })));
  head.appendChild(nav("calNext", "Next month", "›", 1));
  body.appendChild(head);

  const grid = el("div", "cal-grid");
  [["S", "Sunday"], ["M", "Monday"], ["T", "Tuesday"], ["W", "Wednesday"], ["T", "Thursday"], ["F", "Friday"], ["S", "Saturday"]].forEach(d => {
    const x = el("div", "dow", d[0]); x.setAttribute("aria-label", d[1]); grid.appendChild(x);
  });
  const first = new Date(Date.UTC(sv.y, sv.m, 1)).getUTCDay();
  const count = new Date(Date.UTC(sv.y, sv.m + 1, 0)).getUTCDate();
  for (let i = 0; i < first; i++) grid.appendChild(el("div"));
  for (let d = 1; d <= count; d++) {
    const key = `${sv.y}-${pad2(sv.m + 1)}-${pad2(d)}`;
    const has = hasRecorded(key);
    const b = el("button", "day" + (key < today ? " past" : "") + (key === today ? " today" : "") + (has ? " has" : ""), String(d));
    b.type = "button"; b.dataset.key = key; b.id = "d-" + key;
    b.setAttribute("aria-pressed", String(key === sv.sel));
    b.setAttribute("aria-label", dayAriaFmt.format(new Date(utcMs(key)))
      + (key === today ? ", today" : "") + (has ? ", showtimes on record" : ""));
    b.onclick = () => pick(key);
    grid.appendChild(b);
  }
  body.appendChild(grid);

  const foot = el("div", "cal-foot");
  foot.appendChild(el("span", "", "Dot = showtimes on record"));
  const t = el("button", "linkbtn", "Jump to today");
  t.type = "button";
  t.onclick = () => pick(today);
  foot.appendChild(t);
  body.appendChild(foot);
  const fill = el("div", "cal-foot");
  const fb = el("button", "linkbtn", backfill ? `Loading ${backfill.done}/${backfill.total}…` : "Load past days for this month");
  fb.type = "button"; fb.id = "calFill"; fb.disabled = !!backfill; fb.onclick = backfillMonth;
  fill.appendChild(fb);
  if (!backfill && backfillMsg) fill.appendChild(el("span", "", backfillMsg));
  body.appendChild(fill);
  box.appendChild(body);
  if (hadFocus && $(hadFocus)) $(hadFocus).focus();
}

function renderDayHours() {
  const box = $("dayHours"), key = sv.sel;
  box.innerHTML = "";
  let errs = 0;
  PARKS.forEach(p => {
    const rec = monthRec(p.id, key);
    if (!rec || (!rec.days && !rec.err)) return;
    if (!rec.days) { errs++; return; }
    const list = rec.days[key], h = hoursFor(list);
    const c = el("div", "hcard mini"), pn = el("div", "pn", p.name);
    const pill = key === dateKey(new Date()) ? crowdPill(p) : null;   // the crowd index is live, so only on today
    if (pill) pn.appendChild(pill);
    c.appendChild(pn);
    c.appendChild(el("div", "hr", h.op ? rangeText(h.op) : list ? "Closed" : "No hours posted"));
    h.extra.forEach(e => {
      const x = el("div", "ex");
      x.appendChild(el("b", "", extraLabel(e) + " "));
      x.appendChild(document.createTextNode(rangeText(e)));
      c.appendChild(x);
    });
    box.appendChild(c);
  });
  if (errs === PARKS.length) box.appendChild(el("span", "chip", "Park hours unavailable right now"));
  box.hidden = !box.children.length;
}

function renderDay() {
  const key = sv.sel, today = dateKey(new Date()), diff = dayDiff(today, key);
  $("dayTitle").textContent = longDate(key) + (diff === 0 ? " · Today" : diff === 1 ? " · Tomorrow" : diff === -1 ? " · Yesterday" : "");
  renderDayHours();
  const out = $("sout"), sum = $("ssum"), note = $("snote");
  out.innerHTML = ""; sum.innerHTML = ""; note.textContent = ""; note.hidden = false;
  $("doneLabel").hidden = diff !== 0;

  const res = dayShows(key);
  if (res.source === "none") {
    note.hidden = true;
    const loadingLive = diff === 0 && !PARKS.some(p => data[p.id]) && !allFailed;
    out.appendChild(el("div", "msg" + (diff === 0 && allFailed ? " err" : ""),
      loadingLive ? "Loading…"
      : diff < 0 ? (histBusy[key] ? "Loading history…" : histErr[key] || "No showtimes on record for this date.")
      : diff === 0 ? (allFailed || "No showtimes are posted for today.")
      : "The parks haven’t posted showtimes for this date yet. Check back closer to the day."));
    return;
  }

  const q = $("sq").value.trim().toLowerCase(), pf = $("spark").value, tf = $("stype").value, sort = $("ssort").value;
  const nowHM = hmOf(new Date()), hideDone = diff === 0 && $("shideDone").checked;
  const list = res.items.filter(it => (!q || it.name.toLowerCase().includes(q)) && (pf === "all" || it.park.id === pf)
    && (tf === "all" || it.kind === tf) && !(hideDone && it.hm < nowHM));
  const pi = it => PARKS.indexOf(it.park);
  list.sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name) || a.hm.localeCompare(b.hm) || pi(a) - pi(b);
    if (sort === "park") return pi(a) - pi(b) || a.hm.localeCompare(b.hm) || a.name.localeCompare(b.name);
    return a.hm.localeCompare(b.hm) || pi(a) - pi(b) || a.name.localeCompare(b.name);
  });

  const count = k => list.filter(x => x.kind === k).length;
  [`${list.length} ${list.length === 1 ? "showtime" : "showtimes"}`,
   count("parade") ? `${count("parade")} parade${count("parade") === 1 ? "" : "s"}` : "",
   count("show") ? `${count("show")} show${count("show") === 1 ? "" : "s"}` : "",
   count("fire") ? `${count("fire")} fireworks` : ""].filter(Boolean)
    .forEach(t => sum.appendChild(el("span", "", t)));
  note.textContent = res.source === "estimate"
    ? "Estimate. The parks haven’t posted this date yet, so these times copy today’s schedule and may change."
    : diff < 0 ? "From the ThemeParks.wiki history archive, plus anything saved when this page was open that day."
    : "Posted by the parks. Times are Orlando time.";

  if (!list.length) {
    out.appendChild(el("div", "msg", hideDone && res.items.length
      ? "Everything has finished for today. Turn off “Hide finished” to see the full day."
      : "Nothing matches. Clear the search or change the filters."));
    return;
  }
  const row = it => {
    const li = el("li");
    const t = fmtHM(it.hm);
    const b = el("div", "wait clk k-" + it.kind);
    b.appendChild(el("span", "n", t.n));
    b.appendChild(el("span", "u", t.u));
    li.appendChild(b);
    const info = el("div", "info");
    info.appendChild(el("div", "name", it.name));
    info.appendChild(el("div", "meta", [sort === "park" ? "" : it.park.name, KIND[it.kind],
      diff === 0 && it.hm < nowHM ? "Earlier today" : ""].filter(Boolean).join(" · ")));
    li.appendChild(info);
    if (diff === 0 && it.hm < nowHM) li.classList.add("done");
    return li;
  };
  if (sort === "park") {
    PARKS.forEach(p => {
      const mine = list.filter(it => it.park.id === p.id);
      if (!mine.length) return;
      out.appendChild(el("h3", "group", p.name));
      const ul = el("ul"); mine.forEach(it => ul.appendChild(row(it))); out.appendChild(ul);
    });
  } else {
    const ul = el("ul"); list.forEach(it => ul.appendChild(row(it))); out.appendChild(ul);
  }
}

function renderShows() {
  $("out").innerHTML = "";
  const sel0 = sv.sel, hp = ensureHistory(sel0);
  renderCal();
  renderDay();
  hp.then(() => refreshDay(sel0));
  const month = `${sv.y}-${pad2(sv.m + 1)}-01`, sel = sv.sel;
  ensureMonths([month, sel]).then(() => { if (isShows() && sv.sel === sel) { renderDayHours(); renderDay(); } });
}

function currentPark() {
  const h = location.hash.slice(1);
  return PARKS.find(p => p.slug === h) || null;
}

// Compact navigation: a park switcher and one "More" menu. They are built once and only their value is updated afterwards.
// (A second script used to rebuild them on every render, which dropped keyboard focus and closed an open menu, after the
// original code had built a rail of 12 hidden tab buttons and forced a layout to scroll it.)
const MORE_ROUTES = [["Restaurants", "restaurants"], ["Shows & Entertainment", "shows"], ["Trip Planner", "planner"], ["Challenges", "quests"],
  ["Collections", "collections"], ["Community", "community"], ["Food Passport", "food"], ["Go today?", "go"]];
let parkSwitch = null, moreSwitch = null;
function buildNav() {
  parkSwitch = el("select", "park-switch");
  parkSwitch.setAttribute("aria-label", "Choose a theme park");
  // Placeholders can't be picked, so the menu never shows "More…" while you are actually on one of its pages.
  const placeholder = t => { const o = new Option(t, ""); o.disabled = true; return o; };
  parkSwitch.appendChild(placeholder("Parks…"));   // "Choose a park…" was clipped on phones
  PARKS.forEach(p => parkSwitch.appendChild(new Option(p.name, p.slug)));
  parkSwitch.addEventListener("change", () => { if (parkSwitch.value) location.hash = parkSwitch.value; });
  moreSwitch = el("select", "more-switch");
  moreSwitch.setAttribute("aria-label", "More app sections");
  moreSwitch.appendChild(placeholder("More…"));
  MORE_ROUTES.forEach(x => moreSwitch.appendChild(new Option(x[0], x[1])));
  moreSwitch.addEventListener("change", () => { if (moreSwitch.value) location.hash = moreSwitch.value; });
  $("tabs").append(parkSwitch, moreSwitch);
  $("homeTab").onclick = () => { location.hash = "glance"; };
}
function renderTabs(park) {
  if (!parkSwitch) buildNav();
  const route = location.hash.slice(1), more = MORE_ROUTES.some(x => x[1] === route);
  const h = $("homeTab");
  if (isGlance()) h.setAttribute("aria-current", "page"); else h.removeAttribute("aria-current");
  parkSwitch.value = park ? park.slug : "";
  moreSwitch.value = more ? route : "";
}

function parkCard(p) {
  const d = data[p.id];
  const c = el("article", "card pc");
  c.dataset.park = p.slug;
  // The whole card opens the park. A real link on the park name is stretched over the card (.pc-link::after), so a tap
  // anywhere on the overview (tiles, "Ride now", empty space) works on every phone, including iOS Safari, which ignores taps
  // on plain elements that only have a click handler. "Most popular" rows and "Eat now" sit above the stretched link.
  const head = el("div"), h2 = el("h2"), link = el("a", "pc-link", p.name);
  link.href = "#" + p.slug;
  link.setAttribute("aria-label", `${p.name}: open attractions and wait times`);
  h2.appendChild(link); head.appendChild(h2); c.appendChild(head);
  if (!d || (!d.rides.length)) {
    head.appendChild(el("div", "stats", d ? (d.err || "No live data right now.") : "Loading…"));
    c.appendChild(el("div", "more", "See all attractions"));
    return c;
  }
  const avg = avgWait(d.rides), waits = d.rides.filter(r => open(r) && r.wait !== null).map(r => r.wait);
  const tiles = el("div", "pc-tiles");
  [["Open", `${d.rides.filter(open).length}/${d.rides.length}`], ["Avg wait", avg !== null ? avg + " min" : "–"], ["Longest", waits.length ? Math.max(...waits) + " min" : "–"]].forEach(x => {
    const s = el("div", "stat"); s.appendChild(el("div", "k", x[0])); s.appendChild(el("div", "v", x[1])); tiles.appendChild(s);
  });
  c.appendChild(tiles);

  const s = suggest(d.rides);
  const now = el("div", "now");
  now.appendChild(el("div", "lead", "Ride now"));
  if (s) {
    now.appendChild(el("div", "rn", s.name));
    let why = s.wait === 0 ? "Walk-on" : `${s.wait} min wait`;
    if (avg !== null && avg - s.wait >= 5) why += ` · ${avg - s.wait} min under today’s average`;
    else if (s.wait > 45) why = `${s.wait} min wait. Waits are long right now, so this is the best trade-off for a popular ride.`;
    now.appendChild(el("div", "why", why));
  } else now.appendChild(el("div", "why", "No popular rides are posting waits right now."));
  c.appendChild(now);

  const top = el("div", "top");
  top.appendChild(el("h3", "", "Most popular"));
  const ul = el("ul");
  POP[p.id].slice().sort((x, y) => x[1] - y[1]).slice(0, 3).forEach(entry => {
    const r = d.rides.find(x => x.rank === entry[1]);
    const li = el("li");
    if (r) {   // a ride missing from the live feed used to be a focusable "button" that did nothing
      li.tabIndex = 0; li.setAttribute("role", "button"); li.setAttribute("aria-label", `View ${entry[2]} wait-time details`);
      li.addEventListener("click", e => { e.stopPropagation(); openRide(p, r, li); });
      li.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); openRide(p, r, li); } });
    } else li.style.cursor = "default";
    li.appendChild(badge(r));
    const info = el("div", "info");
    info.appendChild(el("div", "name", entry[2]));
    li.appendChild(info);
    ul.appendChild(li);
  });
  top.appendChild(ul);
  c.appendChild(top);

  const size = +$("party").value, bt = bestFor(p.id, size, "T"), bq = bestFor(p.id, size, "Q");
  const e = bt && bq ? (bt.sc >= bq.sc ? bt : bq) : bt || bq;
  if (e) {
    const l = restLink("eat", p, e.r);   // "Eat now" opens that restaurant in My Disney Experience
    l.setAttribute("aria-label", `Eat now: ${e.r.name}. ${MDX_LABEL}`);
    l.appendChild(el("span", "lead", "Eat now"));
    l.appendChild(el("b", "", e.r.name));
    l.appendChild(el("span", "", `${e.t.p}% liked · ` + (e.w !== null ? `${e.w} min walk-up` : "counter service")));
    c.appendChild(l);
  }
  c.appendChild(el("div", "more", "See all attractions"));
  return c;
}


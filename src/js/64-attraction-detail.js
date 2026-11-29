/* ---------- Attraction detail: hourly wait predictions (MC.rides) ---------- */
// Dates and hours are park time (Orlando), like the rest of the page.
const localDateOffset = off => addDays(dateKey(new Date()), off);
// Reduce one entity's history to two plain number arrays (time, wait). A park-day response is huge; seven of them used to be
// kept in memory as parsed JSON for the whole session. Only this compact form is kept now.
function compactSamples(ent){
  const t=[],w=[];
  const add=x=>{
    const wait=x.queue&&x.queue.STANDBY?x.queue.STANDBY.waitTime:(x.standby&&x.standby.waitTime);
    const raw=x.time||x.timestamp||x.date;
    if(!raw || typeof wait!=="number" || wait<0 || wait>600) return;
    const ms=typeof raw==="number"?raw:Date.parse(raw);
    if(ms===ms){t.push(ms);w.push(wait);}                      // ms===ms is false only for NaN
  };
  const opening=ent && ent.opening;
  if(opening && (opening.observedAt || opening.time)) add({...opening,time:opening.observedAt||opening.time});
  const hist=ent && ent.history;
  if(Array.isArray(hist)) for(let i=0;i<hist.length;i++) add(hist[i]);
  return {t,w};
}
const hourShort = h => { h = ((h % 24) + 24) % 24; return (h % 12 || 12) + (h < 12 ? "a" : "p"); };
const PHASE_LABEL = { live: "Live-tuned", today: "Today’s estimate", plan: "Planning estimate" };
// Opening-to-close bars: what was seen today (solid), predicted hours (light) with an 80% range, the best time in green,
// a Ride now / Wait until … call and a Good / Fair / Rough confidence. No history downloads: baked curves + today's waits.
function rideForecast(park, ride) {
  const sec = el("section", "ride-forecast"); sec.setAttribute("aria-label", "Waits by hour");
  const today = dateKey(new Date()), st = schedFor(park, today);
  if (st === undefined) { sec.appendChild(el("p", "chart-loading", "Loading park hours…")); return sec; }
  let ds = today;
  if (!st || Date.now() >= st.closeMs - 30 * 60e3) ds = addDays(today, 1);
  const r = ridePrediction(park, ride, ds);
  const head = el("div", "rf-head");
  head.appendChild(el("h3", "", ds === today ? "Today by the hour" : "Tomorrow by the hour"));
  if (r) head.appendChild(el("span", "rf-phase ph-" + r.phase, PHASE_LABEL[r.phase]));
  sec.appendChild(head);
  if (!r) {
    sec.appendChild(el("p", "note", schedFor(park, ds) === undefined ? "Loading park hours…" : !schedFor(park, ds) ? `${park.name} has no hours posted for ${ds === today ? "today" : "tomorrow"}.`
      : "Not enough recent history to predict this ride’s waits yet. Predictions start once it has posted waits on at least three days."));
    return sec;
  }
  const b = r.best;
  if (b && b.call) {
    const call = el("div", "rf-call call-" + b.code);
    call.appendChild(icon(b.code === "now" ? "checkCircle" : b.code === "wait" ? "clock" : "calendar"));
    const t = el("div");
    t.appendChild(el("b", "", b.call));
    if (b.why) t.appendChild(el("span", "", b.why));
    else if (b.code === "plan" && r.current == null && ds === today && ride.status !== "OPERATING") t.appendChild(el("span", "", statusText(ride.status) + " right now"));
    call.appendChild(t);
    sec.appendChild(call);
  }
  const actual = {}; r.actual.forEach(a => { actual[a.hour] = a.wait; });
  const nowH = r.now, curHour = r.openNow ? Math.floor(nowH) : null, best = new Set((b && b.best || []).map(x => x.hour));
  const vals = r.pred.map(p => Math.max(p.hi || 0, p.wait || 0, actual[p.hour % 24] || 0)).concat([r.current || 0]);
  const max = Math.max(20, ...vals);
  const chart = el("div", "rf-chart");
  chart.style.setProperty("--n", r.pred.length);
  const desc = [];
  r.pred.forEach(p => {
    const h = p.hour, past = nowH != null && h + 1 <= nowH, isNow = curHour === h % 24 && r.openNow;
    const seen = isNow && r.current != null ? r.current : past ? actual[h % 24] : null;
    const col = el("div", "rf-col" + (past ? " rf-past" : isNow ? " rf-now" : " rf-future") + (best.has(h) && !past ? " rf-best" : "") + (past && seen == null ? " rf-nodata" : ""));
    const v = seen != null ? seen : p.wait;
    col.appendChild(el("span", "rf-val", v == null ? "–" : String(v)));
    const track = el("div", "rf-track");
    if (!past && p.lo != null && p.hi != null && !isNow) { const bd = el("i", "rf-band"); bd.style.bottom = (p.lo / max * 100) + "%"; bd.style.height = Math.max(2, (p.hi - p.lo) / max * 100) + "%"; track.appendChild(bd); }
    const bar = el("i", "rf-bar"); bar.style.height = (v == null ? 2 : Math.max(3, v / max * 100)) + "%"; track.appendChild(bar);
    col.appendChild(track);
    col.appendChild(el("span", "rf-hr", isNow ? "Now" : hourShort(h)));
    col.title = `${MC.rides.util.fmtHour(h)}: ${seen != null ? (isNow ? "posted now " : "seen ") + seen + " min" : v == null ? "no estimate" : "about " + p.wait + " min (likely " + p.lo + "–" + p.hi + ")"}`;
    desc.push(col.title);
    chart.appendChild(col);
  });
  chart.setAttribute("role", "img"); chart.setAttribute("aria-label", "Waits by hour. " + desc.join(". "));
  sec.appendChild(chart);
  const lg = el("div", "rf-legend");
  if (r.openNow) lg.appendChild(el("span", "lg-seen", "Seen today"));
  lg.appendChild(el("span", "lg-pred", "Predicted"));
  lg.appendChild(el("span", "lg-best", "Best time"));
  lg.appendChild(el("span", "lg-range", "Likely range"));
  sec.appendChild(lg);
  const conf = el("p", "rf-conf");
  conf.appendChild(el("b", "conf-" + r.conf.word.toLowerCase(), `Confidence: ${r.conf.word}.`));
  conf.appendChild(document.createTextNode(` ${r.conf.note}.`));
  sec.appendChild(conf);
  sec.appendChild(el("p", "note rf-note", "Posted standby waits, rounded to 5 minutes. Predictions come from this ride’s waits over the last week on days with the same closing time, scaled by the crowd forecast" + (r.phase === "live" ? " and tuned to the waits seen today." : ".")));
  return sec;
}
// Short Lightning Lane note for a ride row: "LL 2:35 PM", "LL full", Single Pass price.
function llShort(r) {
  if (!open(r)) return "";
  if (r.ll && r.ll.s === "AVAILABLE") return r.ll.t ? "LL " + parkTime(new Date(r.ll.t)) : "LL available";
  if (r.ll && r.ll.s === "TEMPORARILY_FULL") return "LL full";
  if (r.llp && r.llp.s === "AVAILABLE") return "LL" + (r.llp.t ? " " + parkTime(new Date(r.llp.t)) : "") + (r.llp.price ? " · " + r.llp.price : "");
  if (r.llp && r.llp.s === "TEMPORARILY_FULL") return "LL sold out";
  return "";
}
// The ride sheet: the call (wait now, best time, ride now / wait), the hourly forecast, then photos and the description.
async function openRide(park, ride, opener){
  const body = $("sheetBody"); body.innerHTML = "";
  $("sheetTitle").textContent = ride.name;
  $("sheetSub").textContent = park.name;
  const now = el("section", "ride-now");
  now.appendChild(ride.status === "DOWN" ? textPill("Down", "down big") : open(ride) && ride.wait !== null ? waitPill(ride.wait, "big") : textPill(open(ride) ? "Open" : statusText(ride.status), "big"));
  const facts = el("div", "rn-facts");
  facts.appendChild(el("div", "rn-main", ride.status === "DOWN" ? downText(ride) : open(ride) ? (ride.wait !== null ? "Posted standby wait" : "Open, no wait posted") : statusText(ride.status) + " right now"));
  const meta = el("div", "row-meta");
  const vu = rideVsUsual(park, ride), tr = rideTrend(park, ride);
  if (vu && Math.abs(vu.delta) >= 5) meta.appendChild(el("span", "vs-usual " + (vu.delta < 0 ? "better" : "worse"), `${vu.delta < 0 ? "−" : "+"}${Math.abs(vu.delta)} min vs usual`));
  if (tr && tr.dir !== "flat") meta.appendChild(iconText(tr.dir === "up" ? "up" : "dn", tr.dir === "up" ? "Rising" : "Falling", "trend t-" + tr.dir));
  if (ride.single !== null && ride.single !== undefined && open(ride)) meta.appendChild(iconText("single", `Single rider ${ride.single} min`));
  const lt = llText(ride); if (lt) meta.appendChild(iconText("bolt", lt, "ll-tag"));
  const ht = hoursText(park, ride); if (ht) meta.appendChild(iconText("clock", ht));
  if (meta.children.length) facts.appendChild(meta);
  now.appendChild(facts);
  body.appendChild(now);
  if (ride.status === "DOWN") { const w = el("div", "ride-watch"); w.appendChild(watchBtn(park, ride)); w.appendChild(el("span", "note", "We’ll tell you when it reopens.")); body.appendChild(w); }
  body.appendChild(rideForecast(park, ride));
  const ri = rideInfo(ride);
  if (ri && (ri.i.length || ri.d || ri.h)) {
    const about = el("section", "ride-about");
    about.appendChild(el("h3", "", "About this ride"));
    if (ri.i.length) about.appendChild(photoGallery(ri.i.map(x => disneyImg(x, 800, 450)), ride.name));
    if (ri.d) about.appendChild(el("p", "ride-desc", ri.d));
    if (ri.h) about.appendChild(iconText("ruler", "Height requirement " + ri.h.replace(/(\d)in/, "$1 in").replace(/(\d)cm/, "$1 cm"), "ride-height"));
    body.appendChild(about);
  }
  const actions = el("div", "acts");
  const map = el("button", "act"); map.type = "button";
  map.appendChild(icon("pin"));
  const mt = el("span"); mt.appendChild(el("span", "al", "Show on the park map")); mt.appendChild(el("span", "as", "Where it is, and how far a walk from you")); map.appendChild(mt);
  map.appendChild(icon("chev"));
  map.addEventListener("click", () => { closeSheet(true); openMap(park, ride.id, opener); });
  actions.appendChild(map); body.appendChild(actions);
  showSheet(opener);
}

function parkTimeLabel(iso){
  if(!iso) return "Time not posted";
  const d=new Date(iso); return Number.isNaN(d.getTime())?"Time not posted":parkTime(d);
}
// Smooth-scroll to a section of the park page. Off-screen sections are drawn lazily (content-visibility) using an estimated
// height, so the first trip can stop a little short; once the scroll settles, nudge it exactly into place.
function jumpToSection(id){
  const t=$(id); if(!t) return;
  t.scrollIntoView({behavior:calmMotion()?"auto":"smooth",block:"start"});
  let done=false;
  const settle=()=>{ if(done) return; done=true; if(Math.abs(t.getBoundingClientRect().top-120)<200) t.scrollIntoView({block:"start"}); };
  window.addEventListener("scrollend",settle,{once:true});
  setTimeout(settle,1500);
}
// Park page header: the crowd hero, "you're here", today's notes (Lightning Lane, Early Entry, closures) and section chips.
function renderParkIdentity(park, d) {
  const host = $("parkHero"); host.innerHTML = "";
  host.style.setProperty("--pk", `var(--${park.key})`);
  host.appendChild(crowdCard(park, d));
  const hb = hereBanner(park); if (hb) host.appendChild(hb);
  const tc = todayCard(park); if (tc) host.appendChild(tc);
  const jumps = el("nav", "park-jumps chips scroll"); jumps.setAttribute("aria-label", "Park sections");
  [["parks", "Rides", "park-attractions"], ["sparkle", "Shows", "park-shows"], ["utensils", "Dining", "park-dining"], ["ticket", "Shops", "park-shops"]]
    .filter(x => x[2] !== "park-shops" || (directory[park.id] && directory[park.id].shops.length))   // ThemeParks.wiki lists no shops today
    .forEach(([ic, label, id]) => {
    const a = el("a", "chip"); a.href = `#${id}`; a.appendChild(icon(ic)); a.appendChild(document.createTextNode(label));
    a.addEventListener("click", e => { e.preventDefault(); jumpToSection(id); });
    jumps.appendChild(a);
  });
  const m = el("button", "chip"); m.type = "button"; m.appendChild(icon("map")); m.appendChild(document.createTextNode("Map"));
  m.addEventListener("click", () => openMap(park, null, m));
  jumps.appendChild(m);
  host.appendChild(jumps);
  const head = el("section", "park-section rides-head"); head.id = "park-attractions";
  const sh = secHead("Rides & waits"), sum = el("span", "sec-act summary"); sum.id = "summary"; sh.appendChild(sum);
  head.appendChild(sh);
  host.appendChild(head);
}
function renderParkExtras(park, d) {
  const out = $("parkExtras"), dir = directory[park.id] || {};
  const addSection = (id, title, sub, items, empty, collapse) => {
    const sec = el("section", "park-section"); sec.id = id;
    sec.appendChild(secHead(title, null, null, sub));
    if (!items.length) { sec.appendChild(el("div", "empty", empty)); out.appendChild(sec); return; }
    const mk = list => { const ul = el("ul", "list"); list.forEach(item => {
      const li = el("li"), row = item.rest ? restLink("row", park, item.rest) : el("div", "row");
      if (item.img) {
        const im = el("img", "row-thumb"); im.src = item.img; im.alt = ""; im.loading = "lazy"; im.decoding = "async"; im.referrerPolicy = "no-referrer";
        im.onerror = () => { const s = el("span", "row-ico"); s.appendChild(icon(item.icon)); im.replaceWith(s); };
        row.appendChild(im);
      } else { const ic = el("span", "row-ico"); ic.appendChild(icon(item.icon)); row.appendChild(ic); }
      row.appendChild(rowBody(item.name, [item.detail]));
      if (item.rest) row.appendChild(rowChev()); else row.appendChild(el("span"));
      li.appendChild(row); ul.appendChild(li);
    }); return ul; };
    if (collapse && items.length > 6) {
      sec.appendChild(mk(items.slice(0, 5)));
      const det = el("details", "more-list"), sum = el("summary", "", `Show ${items.length - 5} more`);
      det.append(sum, mk(items.slice(5))); sec.appendChild(det);
    } else sec.appendChild(mk(items));
    out.appendChild(sec);
  };
  const shows = (d.shows || []).map(s => { const ri = rideInfo(s); return { name: s.name, icon: "sparkle", detail: s.times.map(parkTimeLabel).join(" · "), img: ri && ri.i.length ? disneyImg(ri.i[0], 160, 160) : "" }; });
  addSection("park-shows", "Shows", "Today’s posted showtimes", shows, "No showtimes are posted for this park right now.");
  const liveDining = d.dining || [], directoryDining = dir.dining || [];
  const diningById = new Map(liveDining.map(r => [r.id, r]));
  const diningNames = new Map();
  [...directoryDining, ...liveDining].forEach(r => { const live = diningById.get(r.id) || r; diningNames.set(r.id || norm(r.name), live); });
  const dining = Array.from(diningNames.values()).map(r => { const waits = Object.values(r.avail || {}); return { name: r.name, rest: r, icon: "utensils", detail: waits.length ? `Walk-up from ${Math.min(...waits)} min` : r.status === "OPERATING" ? "Open · no walk-up wait posted" : "Hours and menu inside" }; });
  addSection("park-dining", "Dining", "Restaurants and quick service", dining, "Dining listings aren’t available right now. Refresh to try again.", true);
  const shops = (dir.shops || []).map(x => ({ name: x.name, icon: "ticket", detail: "Shop" }));
  // ThemeParks.wiki currently lists no shops at all: show the section only when it does (no permanently empty section)
  if (shops.length) addSection("park-shops", "Shops", "", shops, "", true);
}

// After a refresh, update the live parts of the page you're on instead of rebuilding it, so the photo you're looking at
// and the menu tab you picked stay put. Anything else gets a normal redraw.
function refreshLivePage() {
  const park = currentPark();
  if (park) {
    const d = data[park.id], host = $("rideItems");
    if (d && !d.err && host && host.dataset.park === park.id && $("parkExtras")) {
      stamp(); renderChrome(park);
      renderParkIdentity(park, d); renderRideList(park); fillParkExtras(park);
      return;
    }
  } else if (isRest() && $("rpWait")) {
    const f = findRest(safeDecode(location.hash.slice(3)));
    if (f) { stamp(); $("rpWait").replaceWith(restWaitCard(f.park, f.r)); return; }
  }
  render();
}
let detailParkId = null;
function renderDetail(park) {
  if (detailParkId !== park.id) { $("q").value = ""; detailParkId = park.id; }   // a search for one park's ride doesn't carry to the next
  const d = data[park.id];
  const out = $("out");
  out.innerHTML = "";
  $("parkHero").innerHTML = "";   // otherwise the previous park's banner stayed on screen above a loading or error message
  if (!d) { out.appendChild(msgBox("Loading live waits…", "loading")); return; }
  if (d.err && !d.rides.length) { out.appendChild(msgBox(d.err, "err")); return; }
  renderParkIdentity(park, d);
  if (d.err) out.appendChild(staleBox(`Showing the last waits that loaded${fetchedAt ? " (" + clock(fetchedAt) + ")" : ""}. ${d.err}`));
  // Two stable containers. Searching or sorting rewrites only the ride list; the header and the shows/dining/shops
  // sections stay put.
  const listHost = el("div"); listHost.id = "rideItems"; listHost.dataset.park = park.id; out.appendChild(listHost);
  const extrasHost = el("div"); extrasHost.id = "parkExtras"; extrasHost.dataset.park = park.id; out.appendChild(extrasHost);
  renderRideList(park);
  renderParkExtras(park, d);
  ensureDirectory(park);
  prefetchRestBlobs();   // its dining list links to restaurant pages
}

// Search / sort / hide-closed changed: redraw only the ride list.
function filterRides(park) {
  const host = $("rideItems");
  if (host && host.dataset.park === park.id && data[park.id]) renderRideList(park);
  else renderDetail(park);
}
// Disney's description, photos and height requirement for a ride or show (RIDES, saved by dining_refresh.py).
const rideInfo = r => (r && r.id && RIDES.byId[r.id]) || null;
const disneyImg = (path, w, h) => `https://cdn1.parksmedia.wdprapps.disney.com/resize/mwImage/1/${w}/${h}/75/${path}`;
function photoGallery(urls, name) {
  const hero = el("div", "rp-hero"), gal = el("div", "rp-gal");
  gal.setAttribute("role", "group"); gal.setAttribute("aria-label", `Photos of ${name}`);
  urls.forEach((u, i) => { const im = el("img"); im.src = u; im.alt = `${name}, photo ${i + 1} of ${urls.length}`; im.loading = i ? "lazy" : "eager"; im.decoding = "async"; im.referrerPolicy = "no-referrer"; im.onerror = () => im.remove(); gal.appendChild(im); });
  hero.appendChild(gal);
  if (urls.length > 1) {
    const dots = el("div", "rp-dots"); urls.forEach((_, i) => dots.appendChild(el("i", i ? "" : "on")));
    gal.addEventListener("scroll", debounce(() => { const i = Math.round(gal.scrollLeft / Math.max(1, gal.clientWidth)); [...dots.children].forEach((d, j) => d.classList.toggle("on", i === j)); }, 40));
    hero.appendChild(dots);
  }
  return hero;
}
function renderRideList(park) {
  const host = $("rideItems"), rides = data[park.id].rides;
  host.innerHTML = "";
  const q = $("q").value.trim().toLowerCase();
  const hide = $("hideClosed").checked;
  const sort = $("sort").value;
  // land chips (Queue-Times land lists, baked into LANDS): filter the list to one land
  const lands = [...new Set(rides.map(r => landOf(park, r.id)).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  let land = rideLand[park.key] || "";
  if (land && !lands.includes(land)) land = rideLand[park.key] = "";
  const list = rides.filter(r => (!q || r.name.toLowerCase().includes(q)) && (!hide || open(r)) && (!land || landOf(park, r.id) === land));
  if (lands.length >= 2) {
    const chips = el("div", "chips scroll land-chips"); chips.setAttribute("role", "group"); chips.setAttribute("aria-label", "Filter by land");
    ["", ...lands].forEach(name => {
      const c = el("button", "chip", name || "All lands"); c.type = "button"; c.setAttribute("aria-pressed", String(name === land));
      c.addEventListener("click", () => { rideLand[park.key] = name; renderRideList(park); });
      chips.appendChild(c);
    });
    host.appendChild(chips);
  }
  const rk = r => r.rank === null ? 999 : r.rank;
  list.sort((a, b) => {
    if (sort === "land") { const la = landOf(park, a.id), lb = landOf(park, b.id); if (la !== lb) return !la ? 1 : !lb ? -1 : la.localeCompare(lb); return a.name.localeCompare(b.name); }
    if (sort === "name") return a.name.localeCompare(b.name);
    if (sort === "popular") return rk(a) - rk(b) || a.name.localeCompare(b.name);
    if (open(a) !== open(b)) return open(a) ? -1 : 1;
    const aw = a.wait === null ? -1 : a.wait, bw = b.wait === null ? -1 : b.wait;
    if (aw !== bw) return sort === "shortest" ? aw - bw : bw - aw;
    return a.name.localeCompare(b.name);
  });
  const openN = rides.filter(open).length, avg = avgWait(rides);
  if ($("summary")) $("summary").textContent = rides.length ? `${openN} of ${rides.length} open${avg !== null ? ` · avg ${avg} min` : ""}` : "";
  if (!list.length) {
    host.appendChild(el("div", "empty", rides.length ? "No rides match. Clear the search or show closed rides."
      : "No live data for this park right now. Try again in a few minutes."));
    return;
  }
  let ul = el("ul", "list rides"), lastLand = null;
  list.forEach(r => {
    if (sort === "land" && !land) {
      const ln = landOf(park, r.id) || "Other";
      if (ln !== lastLand) { if (ul.children.length) host.appendChild(ul); host.appendChild(el("h3", "land-head", ln)); ul = el("ul", "list rides"); lastLand = ln; }
    }
    const li = el("li", "ride" + (open(r) ? "" : " is-off")), btn = el("button", "row");
    btn.type = "button";
    btn.setAttribute("aria-label", `${r.name}: ${!open(r) ? (r.status === "DOWN" ? downText(r) : statusText(r.status)) : r.wait === null ? "open, no wait posted" : r.wait + " minute wait"}. Waits by hour and details`);
    btn.addEventListener("click", () => openRide(park, r, btn));
    btn.appendChild(badge(r));
    const bits = [];
    if (r.status === "DOWN") { const s = downSince(r); bits.push(s ? `Down since ${parkTime(new Date(s))}` : "Temporarily down"); }
    else if (open(r) && r.wait === null) bits.push("No wait posted");
    const vu = rideVsUsual(park, r), tr = rideTrend(park, r);
    if (vu && Math.abs(vu.delta) >= 5) bits.push(el("span", "vs-usual " + (vu.delta < 0 ? "better" : "worse"), `${vu.delta < 0 ? "−" : "+"}${Math.abs(vu.delta)} vs usual`));
    if (tr && tr.dir !== "flat") { const t = el("span", "trend t-" + tr.dir); t.appendChild(icon(tr.dir === "up" ? "up" : "dn")); t.setAttribute("aria-label", tr.dir === "up" ? "rising" : "falling"); bits.push(t); }
    const ls = llShort(r); if (ls) bits.push(iconText("bolt", ls, "ll-tag"));
    if (r.single !== null && r.single !== undefined && open(r)) bits.push(iconText("single", r.single + " min"));
    const ht = hoursText(park, r); if (ht) bits.push(ht);
    btn.appendChild(rowBody(r.name, bits));
    const trail = el("span", "row-trail"), ri = rideInfo(r);
    if (ri && ri.i.length) {
      const im = el("img", "row-thumb"); im.src = disneyImg(ri.i[0], 120, 120); im.alt = ""; im.width = 44; im.height = 44;
      im.loading = "lazy"; im.decoding = "async"; im.referrerPolicy = "no-referrer"; im.onerror = () => im.remove();
      trail.appendChild(im);
    }
    btn.appendChild(trail);
    li.appendChild(btn);
    if (r.status === "DOWN") li.appendChild(watchBtn(park, r, "watch-btn icon-only row-act"));
    ul.appendChild(li);
  });
  host.appendChild(ul);
  const d = data[park.id];
  host.appendChild(sourceLine({ check: park.key, crowd: false, live: true }));
  if (d && d.src === "qt") host.insertBefore(el("p", "src-note", "ThemeParks.wiki didn’t answer, so these waits come from Queue-Times.com (no Lightning Lane or ride hours)."), host.firstChild);
}
const rideLand = {};   // park key -> selected land chip ("" = all)
// The directory arrived after the page was drawn: refill just the extras.
function fillParkExtras(park) {
  const host = $("parkExtras");
  if (!host || host.dataset.park !== park.id || !data[park.id]) return;
  host.innerHTML = "";
  renderParkExtras(park, data[park.id]);
}

function render() {
  leaveRetiredRoute();
  const park = currentPark(), dining = isDining(), shows = isShows(), rest = isRest();
  const planner = isPlanner(), go = isGo(), calendar = isCalendar(), more = isMore(), about = isAbout();
  const glance = isGlance();
  renderChrome(park);
  $("detail").hidden = !park;
  $("dining").hidden = !dining;
  $("shows").hidden = !shows;
  $("wx").hidden = !glance;
  $("hours").hidden = !glance;
  $("bestPark").hidden = !glance;
  document.body.dataset.route = routeKey();
  stamp();
  if (park) renderDetail(park);
  else if (rest) renderRestPage();
  else if (dining) renderDining();
  else if (shows) renderShows();
  else if (planner) renderPlanner();
  else if (go) renderGo();
  else if (calendar) renderCalendar();
  else if (more) renderMore();
  else if (about) renderAbout();
  else { renderWeather(); renderGlance(); }
}

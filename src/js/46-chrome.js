/* ---------- app chrome: bottom tab bar, top bar (title, freshness, back), park switcher, appearance ----------
   Tabs: Today (#glance) · Parks (the last park you opened) · Calendar (#calendar) · Map (opens the map sheet) · More (#more).
   Every older route still works: #restaurants, #r/<id>, #shows, #planner, #go, #about and the four park slugs.
   Pages reached from More (and a restaurant page, reached from Restaurants) get a Back button in the top bar. */
const ROUTE_TITLE = { glance: "Today", calendar: "Crowd calendar", more: "More", about: "About & data", restaurants: "Restaurants",
  shows: "Shows & fireworks", planner: "Trip planner", go: "Should I go?" };
const ROUTE_PARENT = { restaurants: "more", shows: "more", planner: "more", go: "more", about: "more", rest: "restaurants" };
const MORE_KEYS = ["more", "about", "restaurants", "rest", "shows", "planner", "go"];
function routeKeyOf(hash) {
  const h = String(hash || "").replace(/^#/, "");
  if (PARKS.some(p => p.slug === h)) return "park";
  if (h.startsWith("r/")) return "rest";
  return ROUTE_TITLE[h] ? h : "glance";
}
const routeKey = () => routeKeyOf(location.hash);
const LASTPARK_KEY = "mc-last-park";
let lastPark = "";
try { lastPark = localStorage.getItem(LASTPARK_KEY) || ""; } catch (e) { /* storage blocked */ }
let prevRoute = "";
let restTitle = "";          // a restaurant page puts the restaurant's name in the top bar          // route key of the page before this one (Back uses history when it was the parent)
function setPageTitle(t) {
  $("pageTitle").textContent = t;
  document.title = t === "Today" ? "Magic Companion · Walt Disney World" : `${t} · Magic Companion`;
}
function renderChrome(park) {
  const key = routeKey();
  if (park && park.slug !== lastPark) { lastPark = park.slug; try { localStorage.setItem(LASTPARK_KEY, lastPark); } catch (e) { /* fine */ } }
  setPageTitle(park ? park.name : key === "rest" ? restTitle || "Restaurant" : ROUTE_TITLE[key]);
  syncTabs();
  $("tabParks").href = "#" + (PARKS.some(p => p.slug === lastPark) ? lastPark : PARKS[0].slug);
  const seg = $("parkSeg");
  seg.hidden = !park;
  seg.querySelectorAll("a").forEach(a => { if (park && a.dataset.park === park.slug) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("tbBack").hidden = !ROUTE_PARENT[key];
  if (ROUTE_PARENT[key]) $("tbBack").setAttribute("aria-label", "Back to " + (ROUTE_TITLE[ROUTE_PARENT[key]] || "previous page"));
}
// Which tab is current (the Map tab while the map sheet is open).
function syncTabs() {
  const key = routeKey();
  const on = { tabToday: key === "glance", tabParks: key === "park", tabCal: key === "calendar", tabMore: MORE_KEYS.includes(key), tabMap: false };
  if (mapOpen) Object.keys(on).forEach(k => { on[k] = k === "tabMap"; });
  Object.keys(on).forEach(id => { const t = $(id); if (on[id]) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current"); });
}
function goBack() {
  const parent = ROUTE_PARENT[routeKey()];
  if (!parent) { location.hash = "glance"; return; }
  if (prevRoute === parent) history.back();
  else location.hash = parent;
}
$("tbBack").addEventListener("click", goBack);

// Run fn once the Back step started by closeMap() has landed (or soon anyway).
function afterPop(fn) {
  let done = false;
  const go = () => { if (done) return; done = true; window.removeEventListener("popstate", go); setTimeout(fn, 0); };
  window.addEventListener("popstate", go);
  setTimeout(go, 400);
}
const calmMotion = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
$("tabbar").addEventListener("click", e => {
  const t = e.target.closest(".tab"); if (!t) return;
  if (t.id === "tabMap") { if (mapOpen) closeMap(); else openMap(null, null, t); return; }
  const href = t.getAttribute("href");
  if (mapOpen) {                       // leaving the map for another tab: close it first, then go
    e.preventDefault(); closeMap();
    afterPop(() => { if (location.hash !== href) location.hash = href.slice(1); else { renderChrome(currentPark()); window.scrollTo(0, 0); } });
    return;
  }
  // tapping the tab you're on scrolls back to the top (like a native app)
  if (location.hash === href || (href === "#glance" && isGlance()) || (t.id === "tabParks" && currentPark() && ("#" + currentPark().slug) === href)) {
    e.preventDefault(); window.scrollTo({ top: 0, behavior: calmMotion() ? "auto" : "smooth" });
  }
});
window.addEventListener("scroll", () => { $("topbar").classList.toggle("scrolled", window.scrollY > 4); }, { passive: true });

/* ----- freshness: "Live · updated 2 min ago" (this element is also the page's readiness signal) ----- */
function agoText(d) { const m = minsAgo(d.getTime()); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `at ${clock(d)}`; }
function stamp() {
  const f = $("fresh"), u = $("updated");
  let text, cls = "";
  if (loading && !fetchedAt) text = "Loading live waits…";
  else if (loading) { text = `Updating… · last ${agoText(fetchedAt)}`; cls = "live"; }
  else if (!fetchedAt) { text = allFailed ? "Offline · live waits unavailable" : "Not updated yet"; cls = "off"; }
  else {
    const m = minsAgo(fetchedAt.getTime());
    cls = allFailed ? "off" : m >= 15 ? "stale" : "live";
    text = `${allFailed ? "Offline" : "Live"} · updated ${agoText(fetchedAt)}`;
  }
  u.textContent = text;
  f.className = "tb-fresh " + cls;
}
setInterval(() => { if (!document.hidden && !loading) stamp(); }, 30e3);

/* ----- appearance: System / Light / Dark, plus Sun mode (maximum contrast, always light) ----- */
const APPEAR_KEY = "mc-appearance";
function getAppearance() { try { return JSON.parse(localStorage.getItem(APPEAR_KEY) || "{}") || {}; } catch (e) { return {}; } }
function applyAppearance(a) {
  const r = document.documentElement;
  r.removeAttribute("data-sun");
  if (a.sun) { r.setAttribute("data-theme", "light"); r.setAttribute("data-sun", ""); }
  else if (a.theme === "light" || a.theme === "dark") r.setAttribute("data-theme", a.theme);
  else r.removeAttribute("data-theme");
  // status bar colour follows the page background
  const bg = getComputedStyle(document.body).backgroundColor;
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    if (a.sun || a.theme === "light" || a.theme === "dark") m.setAttribute("content", bg);
    else m.setAttribute("content", m.media.includes("dark") ? "#060a18" : "#f5f6fa");
  });
}
function setAppearance(a) {
  try { localStorage.setItem(APPEAR_KEY, JSON.stringify(a)); } catch (e) { /* storage blocked: applies for this visit */ }
  applyAppearance(a);
}
applyAppearance(getAppearance());

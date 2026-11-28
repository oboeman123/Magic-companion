/* ---------- swipe right to go back to At a glance (phones) ----------
   Swiping between parks was removed (it switched pages too abruptly). Now a deliberate left-to-right swipe on any other
   page returns to At a glance, which slides in gently. Ignored: swipes that start on a form field, the section chips or
   the suggestions menu; while a ride/restaurant sheet is open; mostly vertical or slow drags; and swipes that start at the
   very left edge, which iPhone and Android use for their own Back gesture. */
let swipe = null;
function goHome() {
  const root = document.documentElement;
  root.classList.remove("nav-back"); void root.offsetWidth;          // restart the slide if it is already running
  root.classList.add("nav-back");
  location.hash = "glance";
  setTimeout(() => root.classList.remove("nav-back"), 400);
}
document.addEventListener("touchstart", e => {
  swipe = null;
  if (e.touches.length !== 1 || sheetOpen || mapOpen || isGlance()) return;
  const t = e.touches[0];
  if (t.clientX < 24) return;                                           // leave the system edge-swipe Back alone
  if (e.target.closest && e.target.closest("input,textarea,select,.park-jumps,.autocomplete-menu,.chart-bars,.map-sheet,.leaflet-container,.rp-gal")) return;
  swipe = { x: t.clientX, y: t.clientY, at: Date.now() };
}, { passive: true });
document.addEventListener("touchend", e => {
  const s = swipe; swipe = null;
  if (!s || !e.changedTouches.length || sheetOpen || mapOpen) return;
  const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
  if (dx < 90 || dx < Math.abs(dy) * 2 || Date.now() - s.at > 700) return;   // a deliberate rightward swipe only
  const a = document.activeElement;
  if (a && /^(input|textarea|select)$/i.test(a.tagName)) return;
  goHome();
}, { passive: true });
document.addEventListener("touchcancel", () => { swipe = null; }, { passive: true });


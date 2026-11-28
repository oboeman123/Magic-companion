/* ---------- search suggestions ----------
   One shared menu placed under whichever field is active. The old version wrapped every text box in a new <div>
   (which broke the toolbar layout, so search boxes stopped stretching), watched the whole page with a MutationObserver,
   looked for list elements that don't exist (so it only ever offered 24 fixed names), and offered rides in unrelated fields. */
const AC_SEEDS = ["Seven Dwarfs Mine Train","TRON Lightcycle / Run","Space Mountain","Haunted Mansion","Pirates of the Caribbean","Jungle Cruise","Tiana’s Bayou Adventure","Peter Pan’s Flight","Big Thunder Mountain Railroad","Guardians of the Galaxy: Cosmic Rewind","Remy’s Ratatouille Adventure","Frozen Ever After","Soarin’ Around the World","Test Track","Spaceship Earth","Avatar Flight of Passage","Kilimanjaro Safaris","Expedition Everest","Na’vi River Journey","Tower of Terror","Mickey & Minnie’s Runaway Railway","Slinky Dog Dash","Millennium Falcon: Smugglers Run","Rock ’n’ Roller Coaster"];
const AC_FIELDS = new Set(["q", "dq", "sq", "stopName"]);   // ride search, restaurant search, show search, planner "Experience"
const ac = { input: null, items: [], active: -1, menu: null };
function acSource(id) {
  const out = new Map();
  const add = (name, kind) => { name = (name || "").replace(/\s+/g, " ").trim(); if (name.length > 2 && name.length < 90) out.set(name.toLowerCase(), { name, kind }); };
  const cp = currentPark(), parks = id === "q" && cp ? [cp] : PARKS;
  parks.forEach(p => {
    const d = data[p.id];
    if (!d) return;
    if (id === "q" || id === "stopName") d.rides.forEach(r => add(r.name, "Attraction"));
    if (id === "dq" || id === "stopName") d.dining.forEach(r => add(r.name, "Dining"));
    if (id === "sq" || id === "stopName") d.shows.forEach(s => add(s.name, "Show"));
  });
  if (id === "stopName") AC_SEEDS.forEach(n => add(n, "Attraction"));   // useful before live data has loaded
  return [...out.values()];
}
function acClose() {
  if (!ac.menu || ac.menu.hidden) return;
  ac.menu.hidden = true; ac.active = -1;
  if (ac.input) { ac.input.setAttribute("aria-expanded", "false"); ac.input.removeAttribute("aria-activedescendant"); }
}
function acDraw(input) {
  const q = input.value.trim().toLowerCase();
  if (q.length < 2) { acClose(); return; }
  const starts = x => x.name.toLowerCase().startsWith(q) ? 0 : 1;
  ac.items = acSource(input.id).filter(x => x.name.toLowerCase().includes(q))
    .sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name)).slice(0, 8);
  if (!ac.items.length) { acClose(); return; }
  if (!ac.menu) {
    const m = el("div", "autocomplete-menu"); m.id = "acMenu"; m.setAttribute("role", "listbox"); m.hidden = true;
    m.addEventListener("mousedown", e => e.preventDefault());                       // keep focus in the field while clicking
    m.addEventListener("click", e => { const b = e.target.closest(".autocomplete-option"); if (b) acChoose(ac.items[+b.dataset.i]); });
    document.body.appendChild(m); ac.menu = m;
  }
  if (ac.input !== input) { input.autocomplete = "off"; input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-controls", "acMenu"); }
  ac.input = input; ac.active = -1;
  ac.menu.innerHTML = "";
  ac.items.forEach((it, i) => {
    const b = el("button", "autocomplete-option"); b.type = "button"; b.id = "acOpt" + i; b.dataset.i = i;
    b.setAttribute("role", "option"); b.setAttribute("aria-selected", "false");
    b.appendChild(el("span", "", it.name)); b.appendChild(el("span", "autocomplete-kind", it.kind));
    ac.menu.appendChild(b);
  });
  const r = input.getBoundingClientRect();
  ac.menu.style.left = (r.left + window.scrollX) + "px"; ac.menu.style.top = (r.bottom + window.scrollY + 4) + "px"; ac.menu.style.width = r.width + "px";
  ac.menu.hidden = false;
  input.setAttribute("aria-expanded", "true");
}
function acChoose(it) {
  const input = ac.input;
  if (!it || !input) return;
  input.value = it.name;
  input.dispatchEvent(new Event("input", { bubbles: true }));   // let the page's own filter react
  acClose(); input.focus();
}
document.addEventListener("input", e => { const t = e.target; if (t && t.tagName === "INPUT" && AC_FIELDS.has(t.id)) acDraw(t); });
document.addEventListener("keydown", e => {
  if (!ac.menu || ac.menu.hidden || e.target !== ac.input) return;
  const n = ac.items.length;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    ac.active = e.key === "ArrowDown" ? (ac.active + 1) % n : (ac.active <= 0 ? n - 1 : ac.active - 1);
    [...ac.menu.children].forEach((b, i) => b.setAttribute("aria-selected", String(i === ac.active)));
    ac.input.setAttribute("aria-activedescendant", "acOpt" + ac.active);
    ac.menu.children[ac.active].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter" && ac.active >= 0) { e.preventDefault(); acChoose(ac.items[ac.active]); }
  else if (e.key === "Escape") { e.stopPropagation(); acClose(); }
});
document.addEventListener("focusout", e => { if (e.target === ac.input) setTimeout(acClose, 140); });
window.addEventListener("resize", acClose);


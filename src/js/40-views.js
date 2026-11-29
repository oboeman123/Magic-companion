/* ---------- views ---------- */
// Every park failed to refresh. With earlier data on hand, keep showing it under a notice (returns false so the caller
// goes on drawing); with nothing to show, print the error and tell the caller to stop.
function failedBanner(out) {
  if (!allFailed) return false;
  const have = PARKS.some(p => data[p.id] && (data[p.id].rides.length || data[p.id].dining.length));
  if (!have) { out.appendChild(msgBox(allFailed, "err")); return true; }
  out.appendChild(staleBox(`Couldn’t refresh. Showing the waits from ${fetchedAt ? clock(fetchedAt) : "earlier"}.`));
  return false;
}
const isDining = () => location.hash === "#restaurants";
const isRest = () => location.hash.startsWith("#r/");
const restHref = r => "#r/" + encodeURIComponent(r.id);
const safeDecode = x => { try { return decodeURIComponent(x); } catch (e) { return ""; } };
const isGlance = () => !currentPark() && !isRest() && !["restaurants", "shows", "planner", "go", "calendar", "more", "about"].includes(location.hash.slice(1));
const isMore = () => location.hash === "#more";
const isAbout = () => location.hash === "#about";
const isPlanner = () => location.hash === "#planner";
const isGo = () => location.hash === "#go";
// Pages that were removed (Challenges, Collections, Community, Food passport). An old bookmark or history entry to one
// lands on At a glance, and the address is swapped for #glance so Back/Refresh don't keep pointing at a dead page.
const RETIRED_ROUTES = ["quests", "collections", "community", "food"];
function leaveRetiredRoute() {
  if (!RETIRED_ROUTES.includes(location.hash.slice(1))) return;
  try { history.replaceState(history.state, "", location.pathname + location.search + "#glance"); } catch (e) { /* the glance page still shows */ }
}

function diningBadge(r, w) {
  if (r.status === "OPERATING" && w !== null) return waitPill(w);
  return textPill(r.status && r.status !== "OPERATING" ? statusText(r.status) : "No wait");
}

function renderDining() {
  const out = $("out");
  out.innerHTML = "";
  $("dsum").innerHTML = "";
  if (failedBanner(out)) return;
  if (!PARKS.some(p => data[p.id])) { out.appendChild(msgBox("Loading restaurants…", "loading")); return; }
  prefetchRestBlobs();
  const size = +$("party").value;
  const q = $("dq").value.trim().toLowerCase();
  const only = $("walkOnly").checked;
  out.appendChild(picks(size));
  let total = 0, withTimes = 0, shown = 0;
  PARKS.forEach(p => {
    const d = data[p.id];
    if (!d) return;
    const all = d.dining.map(r => ({ r, w: typeof r.avail[size] === "number" ? r.avail[size] : null, any: Object.keys(r.avail).length > 0 }));
    total += all.length;
    withTimes += all.filter(x => x.w !== null && x.r.status === "OPERATING").length;
    const list = all.filter(x => (!q || x.r.name.toLowerCase().includes(q)) && (!only || (x.w !== null && x.r.status === "OPERATING")));
    const best = $("dsort").value === "best";
    if (best) list.forEach(x => { x.sc = dScore(p.id, x); });   // score each row once, not on every comparison
    list.sort((a, b) => (best && (b.sc - a.sc)) || (a.w === null) - (b.w === null) || (a.w || 0) - (b.w || 0) || a.r.name.localeCompare(b.r.name));
    if (!list.length) return;
    shown += list.length;
    const head = secHead(p.name);
    const gp = crowdPill(p); if (gp) head.querySelector("h2").append(" ", gp);
    out.appendChild(head);
    const ul = el("ul", "list");
    list.forEach(x => {
      const li = el("li");
      // The row opens the restaurant's own page (photos, menu, details, and a button for My Disney Experience).
      const bt = restLink("row", p, x.r), live = x.w !== null && x.r.status === "OPERATING";
      bt.setAttribute("aria-label", `${x.r.name}. ${live ? x.w + " minute walk-up wait. " : ""}Photos, menu and details`);
      bt.appendChild(diningBadge(x.r, x.w));
      const t = tpFor(p.id, x.r.name);
      bt.appendChild(rowBody(x.r.name, [
        t ? el("span", "rate" + (LV[t.l] >= 2 ? "" : LV[t.l] >= 0 ? " m" : " h"), t.p + "% liked") : null,
        live ? `Walk-up for ${size}` : x.r.status !== "OPERATING" ? "Not operating now" : x.any ? `No time for ${size}` : "No walk-up times",
        t ? (t.s === "T" ? "Table service" : "Quick service") : ""
      ]));
      bt.appendChild(rowChev());
      li.append(bt);
      ul.appendChild(li);
    });
    out.appendChild(ul);
  });
  $("dsum").textContent = total ? `${withTimes} of ${total} restaurants posting a walk-up time for ${size}` : "";
  if (!shown) out.appendChild(el("div", "empty", only
    ? "No restaurants are posting walk-up times for this party size. Try another size, or turn off “Walk-up times”."
    : "No restaurants match your search."));
}

/* ---------- shared row builders ---------- */
// Wait bands for the colour scale (always shown with the number): 0-10, 15-25, 30-45, 50-70, 75+ minutes.
const waitBand = w => w <= 10 ? 0 : w <= 25 ? 1 : w <= 45 ? 2 : w <= 70 ? 3 : 4;
function waitPill(w, cls) {
  const b = el("span", "wpill w-" + waitBand(w) + (cls ? " " + cls : ""));
  b.appendChild(document.createTextNode(String(w)));
  b.appendChild(el("small", "", "min"));
  return b;
}
function textPill(text, cls) { return el("span", "wpill txt" + (cls ? " " + cls : ""), text); }
// Row text: a title and a meta line built from strings or elements (empty ones are skipped).
function rowBody(title, meta) {
  const b = el("span", "row-body");
  b.appendChild(el("span", "row-title", title));
  const bits = (meta || []).filter(Boolean);
  if (bits.length) {
    const m = el("span", "row-meta");
    bits.forEach(x => m.appendChild(typeof x === "string" ? el("span", "", x) : x));
    b.appendChild(m);
  }
  return b;
}
const rowChev = () => { const s = el("span", "row-trail"); s.appendChild(icon("chev")); return s; };
// Section heading: title, optional "See all"-style link, optional one-line explanation.
function secHead(title, actText, actHref, sub) {
  const h = el("div", "sec-head");
  h.appendChild(el("h2", "", title));
  if (actText) { const a = el("a", "more-link", actText); a.href = actHref; a.appendChild(icon("chev")); h.appendChild(a); }
  if (!sub) return h;
  const w = el("div", "sec-wrap"); w.append(h, el("p", "sec-sub", sub)); return w;
}
function msgBox(text, kind) {
  const m = el("div", "msg" + (kind ? " " + kind : ""));
  if (kind === "err") m.appendChild(icon("alert"));
  else if (kind !== "loading") m.appendChild(icon("info"));
  m.appendChild(el("span", "", text));
  return m;
}
function staleBox(text) { const m = el("div", "stale"); m.appendChild(icon("alert")); m.appendChild(el("span", "", text)); return m; }
// "Mini" icon + text span for meta lines.
function iconText(name, text, cls) { const s = el("span", cls || ""); s.appendChild(icon(name)); s.appendChild(document.createTextNode(text)); return s; }

/* ---------- views ---------- */
// Every park failed to refresh. With earlier data on hand, keep showing it under a notice (returns false so the caller
// goes on drawing); with nothing to show, print the error and tell the caller to stop.
function failedBanner(out) {
  if (!allFailed) return false;
  const have = PARKS.some(p => data[p.id] && (data[p.id].rides.length || data[p.id].dining.length));
  if (!have) { out.appendChild(el("div", "msg err", allFailed)); return true; }
  out.appendChild(el("div", "stale", `Couldn’t refresh: ${allFailed} Showing the waits from ${fetchedAt ? clock(fetchedAt) : "earlier"}.`));
  return false;
}
const isDining = () => location.hash === "#restaurants";
const isRest = () => location.hash.startsWith("#r/");
const restHref = r => "#r/" + encodeURIComponent(r.id);
const safeDecode = x => { try { return decodeURIComponent(x); } catch (e) { return ""; } };
const isGlance = () => !currentPark() && !isRest() && !["restaurants", "shows", "planner", "go", "calendar"].includes(location.hash.slice(1));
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
  const b = el("div", "wait " + (r.status !== "OPERATING" || w === null ? "off" : w <= 15 ? "low" : w <= 45 ? "mid" : "high"));
  if (r.status === "OPERATING" && w !== null) {
    b.appendChild(el("span", "n", String(w)));
    b.appendChild(el("span", "u", "min"));
  } else {
    b.classList.add("t");
    b.textContent = r.status !== "OPERATING" ? statusText(r.status) : "No data";
  }
  return b;
}

function renderDining() {
  const out = $("out");
  out.innerHTML = "";
  $("dsum").innerHTML = "";
  if (failedBanner(out)) return;
  if (!PARKS.some(p => data[p.id])) { out.appendChild(el("div", "msg", "Loading…")); return; }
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
    const gh = el("h2", "group", p.name), gp = crowdPill(p);
    if (gp) { gh.appendChild(document.createTextNode(" ")); gh.appendChild(gp); }
    out.appendChild(gh);
    const ul = el("ul");
    list.forEach(x => {
      const li = el("li", "tap");
      // Tapping the restaurant opens it in My Disney Experience (Disney's site on iPhone); the (i) keeps the details sheet
      // with walk-up waits by party size, the rating and today's hours.
      const bt = restLink("rowbtn", p, x.r);
      bt.setAttribute("aria-label", `${x.r.name}. Photos, menu and details`);
      bt.appendChild(diningBadge(x.r, x.w));
      const info = el("div", "info");
      info.appendChild(nameRow(p, x.r));
      info.appendChild(el("div", "meta", x.w !== null && x.r.status === "OPERATING" ? `Walk-up wait for a party of ${size}`
        : x.r.status !== "OPERATING" ? "Not operating right now"
        : x.any ? `No walk-up time for a party of ${size}` : "No walk-up times posted"));
      info.appendChild(el("div", "mdx-hint", "Photos, menu & details →"));
      bt.appendChild(info);
      li.append(bt);
      ul.appendChild(li);
    });
    out.appendChild(ul);
  });
  $("dsum").appendChild(el("span", "", `${withTimes} of ${total} restaurants have a walk-up time for a party of ${size}`));
  if (!shown) out.appendChild(el("div", "msg", only
    ? "No restaurants are posting walk-up times for this party size. Try a different size or show all restaurants."
    : "No restaurants match your search."));
}


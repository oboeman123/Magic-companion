/* ---------- My Disney Experience links ----------
   Disney's page for the restaurant (its own page when the slug is known, otherwise the park's dining list).
   Android (Chrome): an intent link that asks the My Disney Experience app (com.disney.wdw.android) to open that page and
   falls back to the web page if the app is missing or doesn't take the link.
   iPhone/iPad: Disney publishes no app link for dining pages (its apple-app-site-association file only routes
   /passes/renew/ to the app), so iOS opens Disney's official restaurant page in the browser. */
const MDX_ANDROID = "com.disney.wdw.android";
const isAndroid = /Android/i.test(navigator.userAgent);
const DISNEY_WEB = "https://disneyworld.disney.go.com";
// Disney links come from DINING (each one checked to load by dining_refresh.py). Restaurants are matched by ThemeParks.wiki id,
// which carries Disney's own restaurant ID, so renamed pages (e.g. cinderella-royal-table) no longer break. The old guessed
// slugs from the ratings table are only used if they are on the verified list.
let diningNames = null;
function diningEntry(park, r) {
  const id = r && typeof r === "object" ? r.id : null, name = typeof r === "string" ? r : (r && r.name) || "";
  const byId = id && DINING.byId[id];
  if (byId && byId.p) return byId;
  if (!diningNames) {
    diningNames = new Map();
    Object.values(DINING.byId).concat(Object.values(DINING.byName)).forEach(e => {
      if (e.p) diningNames.set(e.p.split("/")[2] + "|" + nrm(e.n), e);
    });
  }
  return diningNames.get(park.slug + "|" + nrm(name)) || byId || null;
}
function disneyDiningUrl(park, r) {
  const base = DISNEY_WEB + "/dining/" + park.slug + "/", e = diningEntry(park, r);
  if (e && e.p) return DISNEY_WEB + e.p;
  const t = tpFor(park.id, typeof r === "string" ? r : r.name);
  if (t && t.d && (!DINING.checked || [...diningNames.values()].some(x => x.p === "/dining/" + park.slug + "/" + t.d + "/"))) return base + t.d + "/";
  return base;   // not on Disney's dining list: the park's dining page
}
// Menus and restaurant-page content are big (about 1.5 MB), so start-up never parses them.
// The single-file page carries them inline in <script type="application/json"> blocks and parses them on first use.
// The published site ships them as separate files (data-src, written by split_data.py) that load only when needed.
const blobs = {}, blobWait = {};
function blobSync(id) {               // the parsed data, or null while a separate file hasn't loaded yet
  if (blobs[id]) return blobs[id];
  const n = document.getElementById(id);
  if (!n) return (blobs[id] = {});
  const txt = (n.textContent || "").trim();
  if (!txt && n.dataset.src) return null;
  try { blobs[id] = JSON.parse(txt || "{}"); } catch (err) { blobs[id] = {}; }
  return blobs[id];
}
function blobLoad(id) {                // a promise for the data; fetches the separate file once
  if (blobSync(id)) return Promise.resolve(blobs[id]);
  if (!blobWait[id]) {
    const src = document.getElementById(id).dataset.src;
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 45000);
    blobWait[id] = fetch(src, { signal: ctrl.signal }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .finally(() => clearTimeout(t))
      .then(j => (blobs[id] = j))
      .catch(() => { delete blobWait[id]; return null; });   // offline: try again next time instead of caching the failure
  }
  return blobWait[id];
}
const REST_BLOBS = ["menuData", "restData"];
const restBlobsReady = () => REST_BLOBS.every(id => blobSync(id));
// Start fetching restaurant data in the background once a page that links to restaurants is showing.
function prefetchRestBlobs() {
  if (restBlobsReady()) return;
  const go = () => REST_BLOBS.forEach(blobLoad);
  if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 3000 }); else setTimeout(go, 1500);
}
function menuFor(park, r) {
  const e = diningEntry(park, r);
  if (!e || !e.f) return null;
  const store = blobSync("menuData");
  if (!store) return null;
  const m = store[e.f];
  return m ? { sections: m[0], periods: m[1], page: e.p ? DISNEY_WEB + e.p + "menus/" : "" } : null;
}
function mdxHref(webUrl) {
  if (!isAndroid) return webUrl;
  return "intent://" + webUrl.replace(/^https:\/\//, "") + "#Intent;scheme=https;package=" + MDX_ANDROID +
    ";S.browser_fallback_url=" + encodeURIComponent(webUrl) + ";end";
}
function restLink(cls, park, r) {   // a restaurant's own page inside the app (falls back to Disney's page when there is no id)
  if (!r || typeof r !== "object" || !r.id) return mdxLink(cls, park, r);
  const a = el("a", cls); a.href = restHref(r); return a;
}
function mdxLink(cls, park, r) {   // r: a restaurant record (preferred, matched by id) or a name
  const a = el("a", cls);
  a.href = mdxHref(disneyDiningUrl(park, r));
  if (!isAndroid) { a.target = "_blank"; a.rel = "noopener"; }   // an intent link must stay in the same tab to launch the app
  return a;
}
const MDX_LABEL = isAndroid ? "Open in My Disney Experience" : "Open on Disney’s site";

function picks(size) {
  const box = el("section", "picks"), g = el("div", "pgrid");
  PARKS.forEach(p => [["T", "Sit-down"], ["Q", "Quick bite"]].forEach(x => {
    const b = bestFor(p.id, size, x[0]); if (!b) return;
    const k = restLink("pick", p, b.r); k.dataset.park = p.slug;
    k.setAttribute("aria-label", `${b.r.name}, ${p.name}. Open the restaurant page`);
    k.appendChild(el("span", "pl", `${p.name} · ${x[1]}`));
    k.appendChild(el("span", "pn2", b.r.name));
    k.appendChild(el("span", "pm", `${b.t.p}% liked · ${LVT[b.t.l].toLowerCase()} for ${x[0] === "T" ? "table service" : "quick service"} · ` + (b.w !== null ? `${b.w} min walk-up` : "no wait posted")));
    k.appendChild(el("span", "mdx-hint", "Photos, menu & details →"));
    g.appendChild(k);
  }));
  box.appendChild(el("h2", "eyebrow", "Best bets right now"));
  if (g.children.length) {
    box.appendChild(g);
    box.appendChild(el("p", "note", `Ranked by TouringPlans reader ratings and today’s walk-up wait for a party of ${size}. Only restaurants rated above average or better are suggested, and counter-service spots don’t post waits.`));
  } else box.appendChild(el("p", "note", "No highly rated restaurants are posting walk-up times right now."));
  return box;
}


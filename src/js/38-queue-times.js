/* ---------- Queue-Times.com: live-wait fallback / cross-check, ride lands, credit line ----------
   Queue-Times has no CORS headers, so the browser reaches it only through our Netlify function
   /.netlify/functions/qt?park=<5|6|7|8> (CDN-cached 2 minutes). On GitHub Pages or a file:// copy that function does not
   exist: one quiet probe finds out and the app simply carries on with ThemeParks.wiki alone.
   LANDS (data/lands.json, baked nightly): ride -> land from Queue-Times' land lists, matched to ThemeParks.wiki ids,
   plus q: Queue-Times ride id -> ThemeParks.wiki id for the fallback.
   Terms: anything shown from Queue-Times carries "Powered by Queue-Times.com" linking to https://queue-times.com/. */
const QT_PARK = { mk: 6, ep: 5, hs: 7, ak: 8 };
const QT_HOME = "https://queue-times.com/";
let qtProxy = null;                 // null = not probed yet, true / false after the probe
const qtCheck = {};                 // park key -> {n, diff, at}: how ThemeParks.wiki and Queue-Times waits compare
let qtCheckAt = 0;
function qtProxyPossible() {
  if (!/^https?:$/.test(location.protocol)) return false;               // file:// single-file copy
  if (/\.github\.io$/i.test(location.hostname)) return false;          // GitHub Pages has no functions
  return true;
}
async function qtFetch(key, timeoutMs) {
  if (qtProxy === false || !qtProxyPossible()) { qtProxy = false; return null; }
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeoutMs || 8000);
  try {
    const r = await fetch(`/.netlify/functions/qt?park=${QT_PARK[key]}`, { signal: ac.signal, headers: { accept: "application/json" } });
    const ct = r.headers.get("content-type") || "";
    if (!r.ok || !/json/.test(ct)) { if (r.status === 404 || !/json/.test(ct)) qtProxy = false; return null; }
    const j = await r.json();
    if (!j || !Array.isArray(j.lands)) return null;
    qtProxy = true;
    return j;
  } catch (e) { return null; } finally { clearTimeout(t); }
}
const qtRidesOf = j => [...(j.lands || []).flatMap(l => l.rides || []), ...(j.rides || [])];
// Queue-Times live -> the app's ride shape, for rides we can match to ThemeParks.wiki ids (LANDS.parks[k].q)
function qtToRides(park, j, prev) {
  const L = LANDS && LANDS.parks && LANDS.parks[park.key], map = (L && L.q) || {}, byId = {};
  (prev || []).forEach(r => { byId[r.id] = r; });
  const out = [];
  qtRidesOf(j).forEach(q => {
    const id = map[q.id]; if (!id) return;
    const old = byId[id], name = old ? old.name : q.name, hit = lookup(park.id, name), upd = Date.parse(q.last_updated);
    out.push({ id, name, status: q.is_open ? "OPERATING" : "CLOSED", wait: q.is_open && typeof q.wait_time === "number" ? q.wait_time : null,
      single: null, rank: hit ? hit[1] : (old ? old.rank : null), ll: null, llp: null, upd: upd || null, hrs: old ? old.hrs : null, fc: null, src: "qt" });
  });
  return out;
}
// Fallback for parks whose ThemeParks.wiki request failed: {index: rides}
async function qtFallbacks(results) {
  const failed = results.map((r, i) => r.status === "fulfilled" && r.value ? -1 : i).filter(i => i >= 0);
  if (!failed.length || !qtProxyPossible() || qtProxy === false) return {};
  const got = await Promise.all(failed.map(i => qtFetch(PARKS[i].key)));
  const out = {};
  failed.forEach((i, k) => { const j = got[k]; if (j) { const rides = qtToRides(PARKS[i], j, data[PARKS[i].id] && data[PARKS[i].id].rides); if (rides.length >= 5) out[i] = rides; } });
  return out;
}
// Cross-check (at most every 10 minutes): matched open rides, median absolute difference of posted waits.
function qtCrossCheck() {
  if (!qtProxyPossible() || qtProxy === false || Date.now() - qtCheckAt < 10 * 60e3) return;
  qtCheckAt = Date.now();
  PARKS.forEach(async p => {
    const j = await qtFetch(p.key); if (!j || !data[p.id] || data[p.id].err) return;
    const mine = {}; data[p.id].rides.forEach(r => { if (r.status === "OPERATING" && typeof r.wait === "number") mine[r.id] = r.wait; });
    const diffs = qtToRides(p, j, data[p.id].rides).filter(r => r.wait != null && r.wait > 0 && mine[r.id] != null).map(r => Math.abs(r.wait - mine[r.id])).sort((a, b) => a - b);
    if (diffs.length >= 5) qtCheck[p.key] = { n: diffs.length, diff: diffs[Math.floor(diffs.length / 2)], at: Date.now() };
  });
}
// Ride -> land name (null when unknown)
function landOf(park, rideId) {
  const L = LANDS && LANDS.parks && LANDS.parks[park.key];
  if (!L || !L.rides) return null;
  const ix = L.rides[rideId]; return ix == null ? null : L.lands[ix] || null;
}
// The credit line shown on Today, the Calendar, park pages and About.
function sourceLine(opts) {
  opts = opts || {};
  const p = el("p", "src-line");
  const a = (text, href) => { const x = el("a", "", text); x.href = href; x.target = "_blank"; x.rel = "noopener"; return x; };
  p.appendChild(document.createTextNode(opts.live === false ? "" : "Live waits: "));
  if (opts.live !== false) { p.appendChild(a("ThemeParks.wiki", "https://www.themeparks.wiki/")); p.appendChild(document.createTextNode(" · ")); }
  p.appendChild(document.createTextNode(opts.crowd ? "Crowd history and forecasts: " : ""));
  const qt = a("Powered by Queue-Times.com", QT_HOME); qt.className = "qt-credit"; p.appendChild(qt);
  if (opts.check && qtCheck[opts.check]) p.appendChild(document.createTextNode(` · cross-checked: waits within ${qtCheck[opts.check].diff} min (median of ${qtCheck[opts.check].n} rides)`));
  return p;
}

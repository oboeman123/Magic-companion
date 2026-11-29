/* ---------- instant start ----------
   The last good live data and weather are saved in this browser. Opening the page paints them straight away (stamped with
   the time they were fetched) while fresh data loads, instead of showing "Loading…" for several seconds on weak park signal.
   Only same-day data under 3 hours old is reused, and a failed refresh keeps showing it with a notice. */
const LIVE_KEY = "magicCompanion.live.v1", LIVE_MAX_AGE = 3 * 3600e3;
function saveLiveCache() {
  const snap = {};
  Object.keys(data).forEach(id => { const d = data[id]; if (d && !d.err) snap[id] = { rides: d.rides, dining: d.dining, shows: d.shows }; });
  try { localStorage.setItem(LIVE_KEY, JSON.stringify({ at: fetchedAt.getTime(), data: snap })); } catch (e) { /* storage unavailable */ }
}
function loadStartupCache() {
  try {
    const c = JSON.parse(localStorage.getItem(LIVE_KEY) || "null");
    if (c && c.data && Date.now() - c.at < LIVE_MAX_AGE && dateKey(new Date(c.at)) === dateKey(new Date())) {
      Object.keys(c.data).forEach(id => {
        const d = c.data[id];
        if (d && Array.isArray(d.rides) && Array.isArray(d.dining) && Array.isArray(d.shows)) data[id] = { ...d, err: null };
      });
      if (Object.keys(data).length) fetchedAt = new Date(c.at);
    }
  } catch (e) { /* no usable cache */ }
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const norm = s => (s || "").toLowerCase().replace(/[’'`™®©]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const clock = d => parkTime(d);   // Orlando time, like every other time in the app (it used the phone's zone)

function lookup(parkId, name) {
  const n = " " + norm(name) + " ";
  return (POP[parkId] || []).find(p => n.includes(" " + p[0] + " ")) || null;
}

// A malformed or empty response must never throw: one bad park used to leave Refresh stuck on "Updating…" forever.
const liveList = json => (json && Array.isArray(json.liveData)) ? json.liveData : [];
function mapRides(json, parkId) {
  return liveList(json).filter(e =>!["RESTAURANT", "SHOW", "SHOP", "STORE", "RETAIL"].includes(e.entityType)).map(e => {
    const w = e.queue && e.queue.STANDBY ? e.queue.STANDBY.waitTime : null;
    const hit = lookup(parkId, e.name), upd = Date.parse(e.lastUpdated);
    return {
      id: e.id,
      name: e.name,
      status: stuckStatus(e.status, upd),
      wait: typeof w === "number" ? w : null,
      single: e.queue && e.queue.SINGLE_RIDER && typeof e.queue.SINGLE_RIDER.waitTime === "number"
        ? e.queue.SINGLE_RIDER.waitTime : null,
      rank: hit ? hit[1] : null,
      ll: llInfo(e.queue && e.queue.RETURN_TIME),
      llp: llInfo(e.queue && e.queue.PAID_RETURN_TIME),  // Lightning Lane Single Pass (paid per ride), with its price
      upd: upd || null,                                  // when ThemeParks.wiki last saw this ride change
      hrs: rideHours(e.operatingHours),                  // today's ride hours, including Early Entry
      fc: tpwForecast(e.forecast)                        // ThemeParks.wiki's own hourly forecast for today, when it has one
    };
  });
}
// ThemeParks.wiki's undocumented /live "forecast" points ({time, waitTime}) -> [[park hour, wait]] for today only.
function tpwForecast(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const today = dateKey(new Date()), out = [];
  list.forEach(f => {
    const t = f && Date.parse(f.time);
    if (t && typeof f.waitTime === "number" && dateKey(new Date(t)) === today) out.push([+hmOf(new Date(t)).slice(0, 2), f.waitTime]);
  });
  return out.length ? out : null;
}
// Lightning Lane return window: state is AVAILABLE, TEMPORARILY_FULL (sold out for now) or FINISHED (not offered / done for the day).
function llInfo(q) {
  if (!q || !q.state) return null;
  const t = q.returnStart ? Date.parse(q.returnStart) : NaN, e = q.returnEnd ? Date.parse(q.returnEnd) : NaN;
  const o = { s: q.state, t: isNaN(t) ? null : t };
  if (!isNaN(e)) o.e = e;
  if (q.price && q.price.formatted) o.price = q.price.formatted;
  return o;
}
// A status that hasn't changed in 18 hours can't be "operating" today (rides open and close every day), so the feed is
// stuck for that entry. Some shows still say OPERATING from last December. Treat those as "no current data".
const stuckStatus = (status, upd) => (status === "OPERATING" && upd && Date.now() - upd > 18 * 3600e3) ? "STALE" : (status || "UNKNOWN");

function mapParkDirectory(json) {
  const roots = json && (json.entities || json.children || json);
  const shops = [], dining = [];
  const walk = value => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== "object") return;
    const type = String(value.entityType || value.type || "").toUpperCase();
    const item = { id:value.id, name:value.name, location:value.location || value.destination || "" };
    if (["SHOP", "STORE", "RETAIL"].includes(type) && value.name) shops.push(item);
    if (["RESTAURANT", "DINING", "FOOD"] .includes(type) && value.name) dining.push(item);
    if (Array.isArray(value.children)) walk(value.children);
    if (Array.isArray(value.entities)) walk(value.entities);
  };
  walk(roots);
  const unique = list => { const seen = new Set(); return list.filter(x => { const k = x.id || norm(x.name); if (seen.has(k)) return false; seen.add(k); return true; }).sort((a,b)=>a.name.localeCompare(b.name)); };
  return { shops:unique(shops), dining:unique(dining) };
}

function mapDining(json) {
  return liveList(json).filter(e => e.entityType === "RESTAURANT").map(e => {
    const avail = {};
    (e.diningAvailability || []).forEach(a => {
      if (typeof a.partySize === "number" && typeof a.waitTime === "number") avail[a.partySize] = a.waitTime;
    });
    const upd = Date.parse(e.lastUpdated);
    return { id: e.id, name: e.name, status: stuckStatus(e.status, upd), avail, hours: Array.isArray(e.operatingHours) ? e.operatingHours : [], upd: upd || null };
  });
}

// Parades, shows and fireworks. Each entry lists its start times as ISO strings.
function computeShowKind(name) {
  const n = norm(name);
  if (/\b(parade|cavalcade|pageant|festival of fantasy|dream the night away)\b/.test(n)) return "parade";
  if (/(fireworks|happily ever after|luminous|enchantment|fantasmic|illuminations|harmonious|symphony of us|dreams that soar|epcot forever|wishes)/.test(n)) return "fire";
  return "show";
}
// The same few dozen show names are classified over and over (every calendar draw), so remember the answer.
const kindMemo = new Map();
function showKind(name) {
  let k = kindMemo.get(name);
  if (k === undefined) { k = computeShowKind(name); kindMemo.set(name, k); }
  return k;
}
function mapShows(json) {
  // Keep real performances happening around today. Character meet-and-greets list their opening hours as one long
  // window (not a show), and the feed still carries some showtimes from last year's holiday parties.
  const now = Date.now();
  const isPerformance = t => {
    if (!t || !t.startTime) return false;
    const a = Date.parse(t.startTime), b = t.endTime ? Date.parse(t.endTime) : NaN;
    if (isNaN(a) || a < now - 18 * 3600e3 || a > now + 36 * 3600e3) return false;
    return isNaN(b) || b - a < 90 * 60e3;   // an all-day window (meet-and-greet hours) isn't a showtime
  };
  return liveList(json).filter(e => e.entityType !== "RESTAURANT" && Array.isArray(e.showtimes) && e.showtimes.length).map(e => ({
    id: e.id,
    name: e.name,
    kind: showKind(e.name),
    times: e.showtimes.filter(isPerformance).map(t => t.startTime)
  })).filter(s => s.times.length);
}

let keyBlocked = false;   // set if the browser refuses requests that carry the key header
async function request(url, withKey) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const opts = { signal: ctrl.signal };
    const useKey = withKey && API_KEY && !keyBlocked;
    if (useKey) opts.headers = { "X-API-Key": API_KEY };
    let res;
    try { res = await fetch(url, opts); }
    catch (e) {
      if (!useKey || e.name === "AbortError") throw e;
      res = await fetch(url, { signal: ctrl.signal });   // works without the key, so the key header is being blocked
      keyBlocked = true;
    }
    // Read the whole body before the timer stops: on weak park signal a download can stall halfway, and an unbounded
    // res.json() used to leave the app "updating…" forever with Refresh disabled.
    const body = [204, 205, 304].includes(res.status) ? null : await res.arrayBuffer();
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  } finally { clearTimeout(timer); }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
// One quick retry for a dropped connection (common on park Wi-Fi). A timeout is not retried: it already cost 15 seconds,
// and repeating the identical request when no key is set only doubled the wait before an error showed.
async function requestRetry(url) {
  try { return await request(url, true); }
  catch (e) { if (e.name === "AbortError") throw e; await sleep(400); return request(url, true); }
}
async function fetchLive(parkId) {
  const url = `${BASE}/entity/${parkId}/live`;
  const res = await requestRetry(url);
  if (res.status === 429) {
    const ra = res.headers.get("Retry-After");   // was "Try again in a minute seconds." when the header was missing
    throw new Error(`The live-wait service is busy. Try again in ${ra && /^\d+$/.test(ra) ? ra + " seconds" : "a minute"}.`);
  }
  if (!res.ok) throw new Error(res.status >= 500 ? "The live-wait service is having trouble right now. Try again in a minute." : "Live waits aren’t available right now. Try again in a minute.");
  return res.json();
}

function friendly(err) {
  if (!err) return "Something went wrong.";
  if (err.name === "AbortError") return "The request timed out.";
  if (err instanceof TypeError) return "Couldn’t reach the live-wait service. Check your connection and tap refresh.";
  return err.message;
}


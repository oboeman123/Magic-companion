/* ---------- history: past showtimes (needs the key for anything older than 7 days) ---------- */
let mePromise = null;
function getMe() {
  if (!mePromise) mePromise = (async () => {
    if (!API_KEY) return null;
    try { const r = await request(`${BASE}/me`, true); return r.ok ? await r.json() : null; } catch (e) { return null; }
  })();
  return mePromise;
}
/* ---------- how far back history can be read ----------
   Without an API key, ThemeParks.wiki serves only a short window of history ("7 days"; a free key gets 30). Asking for a
   day outside it returns HTTP 403 with a body that names the first day you may ask for:
     { error: { type: "HISTORY_WINDOW_EXCEEDED", earliestAllowedDate: "YYYY-MM-DD", message: "..." } }
   The page used to ask for the seven full days before today, which reaches one day past that window, and then treated
   the refusal as fatal and discarded the days that had loaded fine. It now learns the real start date from the reply,
   never asks past it, and uses whatever days are available. */
let historyFloor = null;      // earliest readable park-local day, learned from a 403 (it only ever moves forward)
async function windowError(res, what) {
  let date = null, note = "";
  try { const j = await res.json(), e = (j && j.error) || j || {}; date = e.earliestAllowedDate || null; note = e.message || ""; } catch (e) { /* no body */ }
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}/.test(date)) { date = date.slice(0, 10); if (!historyFloor || date > historyFloor) historyFloor = date; } else date = null;
  const err = new Error(`${what} is older than the history this connection can read.${note ? " " + note : date ? " History starts " + date + "." : ""}`);
  err.windowExceeded = true; err.earliest = date;
  return err;
}
async function historyEarliest() {
  const me = await getMe();
  let e = me && typeof me.historyEarliestDate === "string" && me.historyEarliestDate.length >= 10 ? me.historyEarliestDate.slice(0, 10)
    : addDays(dateKey(new Date()), API_KEY && !keyBlocked ? -29 : -6);   // 7 (or 30) days counted including today
  return historyFloor && historyFloor > e ? historyFloor : e;
}
function findRows(o, depth) {
  if (!o || typeof o !== "object" || depth < 0) return [];
  const vals = Array.isArray(o) ? o : Object.values(o);
  for (const v of vals) if (Array.isArray(v) && v.length && v[0] && typeof v[0] === "object" && "time" in v[0]) return v;
  for (const v of vals) if (v && typeof v === "object") { const r = findRows(v, depth - 1); if (r.length) return r; }
  return [];
}
// A park-level history response lists every entity in the park; keep the ones that had showtimes that day.
function parseHistoryDay(json, key) {
  const out = {};
  const ents = Array.isArray(json && json.entities) ? json.entities : [json || {}];
  ents.forEach(ent => {
    const meta = ent.entity && typeof ent.entity === "object" ? ent.entity : ent;
    const name = meta.name || meta.entityName;
    if (!name || meta.entityType === "RESTAURANT") return;
    const all = findRows(ent, 2).slice();
    if (ent.opening) all.push(ent.opening);
    all.forEach(r => (Array.isArray(r.showtimes) ? r.showtimes : []).forEach(st => {
      const d = st && st.startTime ? new Date(st.startTime) : null;
      if (!d || isNaN(d) || dateKey(d) !== key) return;
      const arr = out[name] = out[name] || [];
      const t = hmOf(d);
      if (!arr.includes(t)) arr.push(t);
    }));
  });
  return out;
}
const histBusy = {}, histErr = {}, histAt = {}, winErr = {};
/* One park-day history download serves both the Shows calendar (past showtimes) and the ride sheet (hourly waits).
   They used to be two separate fetches of the same URL with two caches. The response is parsed once into both compact
   forms and the raw JSON is dropped. Days 4+ back are final, so they are kept for the session; recent days, which the
   archive is still filling in, are re-read after 10 minutes. */
const parkDayCache = {};
function loadParkDay(parkId, date) {
  const key = parkId + "|" + date, c = parkDayCache[key];
  const final = date <= addDays(dateKey(new Date()), -4);
  if (c && (final || Date.now() - c.at < 6e5)) return c.p;
  const p = (async () => {
    const res = await fetchRes(`${BASE}/entity/${parkId}/history?date=${date}`);
    if (res.status === 429) {
      let s = null;
      try { const j = await res.json(); s = (j.error && j.error.retryAfter) || j.retryAfter || res.headers.get("Retry-After"); } catch (e) { /* no body */ }
      throw new Error(`The ThemeParks.wiki history limit is used up for now. Try again in ${s && isFinite(+s) ? Math.max(1, Math.ceil(+s / 60)) + " min" : "a while"}.`);
    }
    if (res.status === 403) throw await windowError(res, "That date");
    if (!res.ok) throw new Error("Past showtimes aren’t available right now. Try again later.");
    const json = await res.json();
    const ents = (Array.isArray(json && json.entities) ? json.entities : []).map(ent => {
      const meta = ent.entity || ent, s = compactSamples(ent);
      return { id: ent.id, mid: meta.id, name: norm(meta.name || meta.entityName), t: s.t, w: s.w };
    }).filter(e => e.t.length);
    return { shows: parseHistoryDay(json, date), ents };
  })();
  parkDayCache[key] = { p, at: Date.now() };
  p.catch(() => { if (parkDayCache[key] && parkDayCache[key].p === p) delete parkDayCache[key]; });   // failures are retried next time
  return p;
}
const fetchParkHistory = (parkId, key) => loadParkDay(parkId, key).then(x => x.shows);
function ensureHistory(key) {
  const today = dateKey(new Date());
  if (key >= today) return Promise.resolve();
  if (showLog[key] && showLog[key]._h) return Promise.resolve();
  if (histBusy[key]) return histBusy[key];
  if (histAt[key] && Date.now() - histAt[key] < 6e5 && !histErr[key]) return Promise.resolve();
  histBusy[key] = (async () => {
    delete histErr[key]; delete winErr[key];
    try {
      const earliest = await historyEarliest();
      if (key < earliest) { histErr[key] = `History for this date is outside your plan’s window (it starts ${earliest}).`; return; }
      // allSettled: one park failing (rate limit, hiccup) no longer throws away the three parks that loaded fine.
      const settled = await Promise.allSettled(PARKS.map(p => fetchParkHistory(p.id, key)));
      const firstFail = settled.find(r => r.status === "rejected");
      if (settled.every(r => r.status === "rejected")) throw firstFail.reason;
      const d = showLog[key] = showLog[key] || {};
      settled.forEach((r, i) => {
        if (r.status !== "fulfilled") return;
        const names = Object.keys(r.value), p = PARKS[i];
        if (!names.length) return;
        const pk = d[p.id] = d[p.id] || {};
        names.forEach(n => { const arr = pk[n] = pk[n] || []; r.value[n].forEach(t => { if (!arr.includes(t)) { arr.push(t); logDirty = true; } }); });
      });
      // recording runs 2 to 3 days behind, so recent days stay open; a day with a failed park stays open so it is retried
      if (key <= addDays(today, -4) && !firstFail && !d._h) { d._h = 1; logDirty = true; }
      histAt[key] = Date.now();
      saveLog();
      if (firstFail) throw firstFail.reason;   // keep what loaded, but still say some of it is missing
    } catch (e) {
      if (e.windowExceeded) winErr[key] = true;
      histErr[key] = friendly(e) + (keyBlocked ? " (This browser blocks the API key header, so only the last 7 days are available.)" : "");
    } finally { delete histBusy[key]; }
  })();
  return histBusy[key];
}
let backfill = null, backfillMsg = "";
async function backfillMonth() {
  if (backfill) return;
  backfill = { done: 0, total: 0 };         // claim it straight away so a double tap can't start two loops
  try {
    const today = dateKey(new Date()), earliest = await historyEarliest();
    const days = [], n = new Date(Date.UTC(sv.y, sv.m + 1, 0)).getUTCDate();
    for (let d = 1; d <= n; d++) {
      const k = `${sv.y}-${pad2(sv.m + 1)}-${pad2(d)}`;
      if (k < today && k >= earliest && !(showLog[k] && showLog[k]._h)) days.push(k);
    }
    backfillMsg = "";
    if (!days.length) { backfillMsg = "Nothing more to load for this month."; return; }
    backfill.total = days.length;
    if (isShows()) renderCal();
    let failed = "", stopped = false;
    for (const k of days) {
      if (!isShows()) { stopped = true; break; }   // they left the Shows tab: stop downloading history they can't see
      await ensureHistory(k);
      backfill.done++;
      if (histErr[k]) { if (winErr[k]) continue; failed = histErr[k]; break; }   // a day that is too old is skipped; the newer days still load
      if (isShows()) renderCal();
    }
    backfillMsg = failed || (stopped ? "" : `Loaded ${days.length} day${days.length === 1 ? "" : "s"}.`);
  } finally {
    backfill = null;
    if (isShows()) { renderCal(); renderDay(); }
  }
}
function refreshDay(key) {
  if (!isShows()) return;
  const b = $("d-" + key);
  if (b && hasRecorded(key)) b.classList.add("has");
  if (sv.sel === key) renderDay();
}

function hoursFor(list) {
  const es = (list || []).filter(e => e.openingTime && e.closingTime)
    .sort((a, b) => new Date(a.openingTime) - new Date(b.openingTime));
  return { op: es.find(e => e.type === "OPERATING") || null,
           extra: es.filter(e => e.type === "EXTRA_HOURS" || e.type === "TICKETED_EVENT" || e.type === "PRIVATE_EVENT") };
}
const extraLabel = e => e.description || ({ EXTRA_HOURS: "Extra hours", TICKETED_EVENT: "Special event", PRIVATE_EVENT: "Private event" }[e.type]) || "Event";
const rangeText = e => `${parkTime(new Date(e.openingTime))} – ${parkTime(new Date(e.closingTime))}`;


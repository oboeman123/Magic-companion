/* ---------- today's ride info: Lightning Lane prices, ride hours, data freshness, down rides ---------- */
// Lightning Lane prices for today from the park schedule ("purchases"): Multi Pass, Premier Pass and each Single Pass ride.
function llToday(park) {
  const today = dateKey(new Date()), rec = monthRec(park.id, today), list = rec && rec.days && rec.days[today];
  if (!list) return null;
  const seen = new Set(), ps = [];
  list.forEach(e => (e.purchases || []).forEach(x => { if (x && x.name && !seen.has(x.id || x.name)) { seen.add(x.id || x.name); ps.push(x); } }));
  if (!ps.length) return null;
  const price = x => (x.price && x.price.formatted) || "";
  const pick = re => { const x = ps.find(y => re.test(y.name)); return x ? { price: price(x), available: x.available !== false } : null; };
  return {
    multi: pick(/multi pass/i), premier: pick(/premier/i),
    single: ps.filter(x => x.type === "ATTRACTION").map(x => ({ name: x.name.replace(/^Lightning Lane (Single Pass )?for /i, ""), price: price(x), available: x.available !== false })),
  };
}
// One line of Lightning Lane status for a ride: Multi Pass next return time, or Single Pass price and time.
function llText(r) {
  if (!open(r)) return "";
  const bits = [];
  if (r.llp && (r.llp.s === "AVAILABLE" || r.llp.s === "TEMPORARILY_FULL"))
    bits.push(`Single Pass${r.llp.price ? " " + r.llp.price : ""}${r.llp.s === "TEMPORARILY_FULL" ? " sold out" : r.llp.t ? " · return " + parkTime(new Date(r.llp.t)) : ""}`);
  if (r.ll && r.ll.s === "AVAILABLE") bits.push("Lightning Lane" + (r.ll.t ? " · return " + parkTime(new Date(r.ll.t)) + (r.ll.e ? "–" + parkTime(new Date(r.ll.e)) : "") : " available"));
  else if (r.ll && r.ll.s === "TEMPORARILY_FULL") bits.push("Lightning Lane sold out");
  return bits.join(" · ");
}
// Ride hours for today (ThemeParks.wiki operatingHours): regular hours and Early Entry, as [start, end] in ms.
function rideHours(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const today = dateKey(new Date()), out = {};
  list.forEach(h => {
    const a = h && Date.parse(h.startTime), b = h && Date.parse(h.endTime);
    if (!a || !b || dateKey(new Date(a)) !== today) return;
    if (/early/i.test(h.type || "")) out.ee = [a, b];
    else if (/operat/i.test(h.type || "") && !out.op) out.op = [a, b];
  });
  return out.op || out.ee ? out : null;
}
function hoursText(park, r) {
  const h = r.hrs; if (!h) return "";
  const now = Date.now(), clk = parkClock(park, now), bits = [];
  if (h.ee && now < h.ee[1]) bits.push(`Early Entry ${parkTime(new Date(h.ee[0]))}–${parkTime(new Date(h.ee[1]))}`);
  if (h.op && !open(r) && now < h.op[0]) bits.push(`Opens ${parkTime(new Date(h.op[0]))}`);
  else if (h.op && open(r) && clk && clk.closes && h.op[1] < clk.closes - 15 * 60e3 && now < h.op[1]) bits.push(`Closes ${parkTime(new Date(h.op[1]))}`);
  return bits.join(" · ");
}
// The park feed stalls now and then. Its newest "last updated" stamp says how fresh the waits are while the park is open.
function feedAgeMin(park) {
  const d = data[park.id]; if (!d || !fetchedAt) return null;
  const clk = parkClock(park, Date.now()); if (!clk || !clk.open || Date.now() - clk.opens < 60 * 60e3) return null;
  const newest = Math.max(0, ...d.rides.map(r => r.upd || 0), ...d.dining.map(r => r.upd || 0));
  return newest ? Math.round((fetchedAt.getTime() - newest) / 60e3) : null;
}
const feedStale = park => { const a = feedAgeMin(park); return a !== null && a >= 45; };
const minsAgo = t => Math.max(0, Math.round((Date.now() - t) / 60e3));
const durText = m => m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;

// ----- down rides: when each went down and came back today, and "tell me when it's back up"
const DOWN_KEY = "mc-down-v1", WATCH_KEY = "mc-watch-v1";
let downLog = { date: "", open: {}, back: [] }, watch = new Set();
try { const o = JSON.parse(localStorage.getItem(DOWN_KEY) || "null"); if (o && o.date === dateKey(new Date())) downLog = o; } catch (e) { /* none yet */ }
try { watch = new Set(JSON.parse(localStorage.getItem(WATCH_KEY) || "[]")); } catch (e) { /* none yet */ }
const saveDown = () => { try { localStorage.setItem(DOWN_KEY, JSON.stringify(downLog)); } catch (e) { /* storage full */ } };
const saveWatch = () => { try { localStorage.setItem(WATCH_KEY, JSON.stringify([...watch])); } catch (e) { /* storage full */ } };
// Called with each fresh copy of a park's rides. A ride's "last updated" stamp is when its status last changed,
// so it dates the breakdown (or the reopening) better than the moment this app happened to look.
function trackDowns(park, rides) {
  const today = dateKey(new Date()), now = Date.now();
  if (downLog.date !== today) downLog = { date: today, open: {}, back: [] };
  rides.forEach(r => {
    const rec = downLog.open[r.id];
    if (!rec && r.status === "OPERATING" && watch.has(r.id)) {   // watched while down (from saved data), reopened before we saw it
      watch.delete(r.id); alertBack(park, r, 0); return;
    }
    if (r.status === "DOWN") {
      if (!rec) downLog.open[r.id] = { name: r.name, park: park.id, since: r.upd && r.upd <= now && dateKey(new Date(r.upd)) === today ? r.upd : now };
    } else if (rec) {
      delete downLog.open[r.id];
      if (r.status !== "OPERATING") return;             // closed for the night, not "back up"
      const at = r.upd && r.upd > rec.since && r.upd <= now ? r.upd : now;
      downLog.back.unshift({ id: r.id, name: r.name, park: park.id, since: rec.since, at });
      downLog.back = downLog.back.slice(0, 30);
      if (watch.has(r.id)) { watch.delete(r.id); saveWatch(); alertBack(park, r, Math.round((at - rec.since) / 60e3)); }
    }
  });
  // a watched ride that closed for the night (or went to refurbishment) stops being watched
  rides.forEach(r => { if (watch.has(r.id) && r.status !== "DOWN" && r.status !== "OPERATING") watch.delete(r.id); });
  saveWatch(); saveDown();
}
const downSince = r => (downLog.date === dateKey(new Date()) && downLog.open[r.id]) ? downLog.open[r.id].since : null;
const watchingDown = () => [...watch].some(id => downLog.open[id]);
function downText(r) {
  if (r.status !== "DOWN") return "";
  const s = downSince(r);
  return s ? `Down since ${parkTime(new Date(s))} (${durText(minsAgo(s))})` : "Temporarily down";
}
// The bell button: watch a down ride and get told when it reopens.
function watchBtn(park, r, cls) {
  const b = el("button", cls || "watch-btn"); b.type = "button";
  const iconOnly = /icon-only/.test(cls || "");
  const paint = () => {
    const on = watch.has(r.id);
    b.innerHTML = "";
    b.appendChild(icon(on ? "bellOn" : "bell"));
    if (!iconOnly) b.appendChild(el("span", "", on ? "Watching" : "Alert me"));
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? `Stop alerts for ${r.name}` : `Alert me when ${r.name} is back up`);
  };
  b.addEventListener("click", e => {
    e.stopPropagation();
    if (watch.has(r.id)) { watch.delete(r.id); saveWatch(); paint(); return; }
    watch.add(r.id); saveWatch(); paint();
    if ("Notification" in window && Notification.permission === "default") { try { Notification.requestPermission().catch(() => {}); } catch (err) { /* old Safari */ } }
    registerSW();
    toast(`We’ll tell you when ${r.name} is back up. Keep Magic Companion open: it checks every 2 minutes while you watch a ride.`, null, "bellOn");
  });
  paint();
  return b;
}
let swReg = null;
function registerSW() {   // only for showing notifications on Android; there is no offline caching
  if (swReg || !("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
  swReg = navigator.serviceWorker.register("sw.js").catch(() => null);
}
function alertBack(park, r, mins) {
  const msg = `${r.name} is back up${mins > 0 ? ` after about ${durText(mins)} down` : ""}.`;
  toast(msg, "#" + park.slug, "checkCircle");
  try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) { /* not supported */ }
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body: `${park.name} · posted wait ${typeof r.wait === "number" ? r.wait + " min" : "not posted yet"}`, tag: "back-" + r.id };
  Promise.resolve(swReg).then(reg => reg && reg.showNotification ? reg.showNotification(msg, opts) : new Notification(msg, opts))
    .catch(() => { try { new Notification(msg, opts); } catch (e) { /* this browser only shows the in-app message */ } });
}
let toastTimer = 0;
function toast(text, href, ic) {
  let t = $("toast");
  if (!t) { t = el("div", "toast"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.innerHTML = ""; t.hidden = false;
  t.style.animation = "none"; void t.offsetWidth; t.style.animation = "";
  t.appendChild(icon(ic || "info"));
  t.appendChild(el("span", "", text));
  if (href) { const a = el("a", "", "View"); a.href = href; a.onclick = () => { t.hidden = true; }; t.appendChild(a); }
  const x = el("button"); x.type = "button"; x.setAttribute("aria-label", "Dismiss"); x.appendChild(icon("x")); x.onclick = () => { t.hidden = true; }; t.appendChild(x);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 12000);
}

// ----- the park page's "Today at …" card: Lightning Lane, Early Entry, rides down / back up, refurbishments
function todayCard(park) {
  const d = data[park.id]; if (!d) return null;
  const box = el("section", "today-card"); box.setAttribute("aria-label", `Today at ${park.name}`);
  const age = feedAgeMin(park);
  if (age !== null && age >= 45) { const w = el("p", "today-warn"); w.appendChild(icon("alert")); w.appendChild(el("span", "", `The live feed hasn’t changed in ${durText(age)}, so waits may be out of date.`)); box.appendChild(w); }
  const line = (ic, label, value, cls) => {
    const r = el("div", "tc-row" + (cls ? " " + cls : ""));
    const i = el("span", "tc-ico"); i.appendChild(icon(ic)); r.appendChild(i);
    const t = el("div", "tc-text"); t.appendChild(el("b", "", label)); if (value) t.appendChild(el("span", "", value)); r.appendChild(t);
    return r;
  };
  // Lightning Lane: one summary line, the per-ride prices folded away
  const ll = llToday(park), liveSingle = d.rides.filter(r => r.llp && (r.llp.s === "AVAILABLE" || r.llp.s === "TEMPORARILY_FULL"));
  if (ll || liveSingle.length) {
    const det = el("details", "tc-ll"), sm = el("summary");
    const sumBits = [];
    if (ll && ll.multi) sumBits.push(`Multi Pass ${ll.multi.price}${ll.multi.available ? "" : " sold out"}`);
    if (ll && ll.premier) sumBits.push(`Premier ${ll.premier.price}`);
    const singles = new Map();
    (ll ? ll.single : []).forEach(x => singles.set(norm(x.name), { name: x.name, price: x.price, ok: x.available, t: null }));
    liveSingle.forEach(r => { const k = norm(r.name), o = singles.get(k) || { name: r.name }; singles.set(k, { ...o, price: r.llp.price || o.price, ok: r.llp.s === "AVAILABLE", t: r.llp.t }); });
    if (singles.size) sumBits.push(`${singles.size} Single Pass`);
    sm.appendChild(line("bolt", "Lightning Lane", sumBits.join(" · ")));
    det.appendChild(sm);
    const ul = el("ul", "tc-list");
    const item = (label, val, ok) => { const li = el("li"); li.append(el("span", "", label), el("b", ok === false ? "sold" : ok ? "avail" : "", val)); ul.appendChild(li); };
    if (ll && ll.multi) item("Multi Pass", `${ll.multi.price} · ${ll.multi.available ? "available" : "sold out"}`, ll.multi.available);
    if (ll && ll.premier) item("Premier Pass", `${ll.premier.price} · ${ll.premier.available ? "available" : "sold out"}`, ll.premier.available);
    singles.forEach(x => item(x.name, `${x.price || ""}${x.price ? " · " : ""}${x.ok ? (x.t ? "return " + parkTime(new Date(x.t)) : "available") : "sold out"}`, x.ok));
    det.appendChild(ul);
    det.appendChild(el("p", "note", "Prices are per person, from the park’s schedule."));
    box.appendChild(det);
  }
  const now = Date.now(), ee = d.rides.filter(r => r.hrs && r.hrs.ee && now < r.hrs.ee[1]);
  if (ee.length) { const w = ee[0].hrs.ee; box.appendChild(line("today", `Early Entry ${parkTime(new Date(w[0]))}–${parkTime(new Date(w[1]))}`, "Resort guests · " + ee.map(r => r.name).join(", "))); }
  const down = d.rides.filter(r => r.status === "DOWN");
  if (down.length) {
    const sec = el("div", "tc-group");
    sec.appendChild(line("wrench", `Down right now (${down.length})`, ""));
    const ul = el("ul", "tc-list");
    down.forEach(r => { const li = el("li", "tc-down"); const t = el("span"); t.appendChild(el("span", "tc-name", r.name)); t.appendChild(el("small", "", downText(r).replace(/^Down /, ""))); li.append(t, watchBtn(park, r)); ul.appendChild(li); });
    sec.appendChild(ul); box.appendChild(sec);
  }
  const back = downLog.date === dateKey(new Date()) ? downLog.back.filter(x => x.park === park.id).slice(0, 5) : [];
  if (back.length) box.appendChild(line("checkCircle", "Back up today", back.map(x => `${x.name} (${parkTime(new Date(x.at))})`).join(", "), "good"));
  const refurb = d.rides.filter(r => r.status === "REFURBISHMENT");
  if (refurb.length) box.appendChild(line("alert", "Closed for refurbishment", refurb.map(r => r.name).join(", "), "muted"));
  return box.children.length ? box : null;
}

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
// The 🔔 button: watch a down ride and get told when it reopens.
function watchBtn(park, r, cls) {
  const b = el("button", cls || "watch-btn"); b.type = "button";
  const paint = () => {
    const on = watch.has(r.id);
    b.textContent = on ? "🔔 Watching" : "🔔 Alert me";
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? `Stop alerts for ${r.name}` : `Alert me when ${r.name} is back up`);
  };
  b.addEventListener("click", e => {
    e.stopPropagation();
    if (watch.has(r.id)) { watch.delete(r.id); saveWatch(); paint(); return; }
    watch.add(r.id); saveWatch(); paint();
    if ("Notification" in window && Notification.permission === "default") { try { Notification.requestPermission().catch(() => {}); } catch (err) { /* old Safari */ } }
    registerSW();
    toast(`We’ll tell you when ${r.name} is back up. Keep Magic Companion open: it checks every 2 minutes while you watch a ride.`);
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
  toast("✅ " + msg, "#" + park.slug);
  try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) { /* not supported */ }
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body: `${park.name} · posted wait ${typeof r.wait === "number" ? r.wait + " min" : "not posted yet"}`, tag: "back-" + r.id };
  Promise.resolve(swReg).then(reg => reg && reg.showNotification ? reg.showNotification(msg, opts) : new Notification(msg, opts))
    .catch(() => { try { new Notification(msg, opts); } catch (e) { /* this browser only shows the in-app message */ } });
}
let toastTimer = 0;
function toast(text, href) {
  let t = $("toast");
  if (!t) { t = el("div", "toast"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.innerHTML = ""; t.hidden = false;
  t.appendChild(el("span", "", text));
  if (href) { const a = el("a", "", "View"); a.href = href; a.onclick = () => { t.hidden = true; }; t.appendChild(a); }
  const x = el("button", "", "✕"); x.type = "button"; x.setAttribute("aria-label", "Dismiss"); x.onclick = () => { t.hidden = true; }; t.appendChild(x);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 12000);
}

// ----- the park page's "Today at …" card
function todayCard(park) {
  const d = data[park.id]; if (!d) return null;
  const box = el("section", "today-card"); box.setAttribute("aria-label", `Today at ${park.name}`);
  box.appendChild(el("h3", "", `Today at ${park.name}`));
  let any = false;
  const age = feedAgeMin(park);
  if (age !== null && age >= 45) { box.appendChild(el("p", "today-warn", `⚠️ The live feed hasn’t changed in ${durText(age)}, so waits may be out of date. They’ll update when the feed catches up.`)); any = true; }
  // Lightning Lane
  const ll = llToday(park), liveSingle = d.rides.filter(r => r.llp && (r.llp.s === "AVAILABLE" || r.llp.s === "TEMPORARILY_FULL"));
  if (ll || liveSingle.length) {
    any = true;
    const sec = el("div", "today-sec"); sec.appendChild(el("h4", "", "⚡ Lightning Lane"));
    const row = (label, val, ok) => { const r = el("div", "today-row"); r.append(el("span", "", label), el("b", ok === false ? "sold" : ok ? "avail" : "", val)); sec.appendChild(r); };
    if (ll && ll.multi) row("Multi Pass", `${ll.multi.price} · ${ll.multi.available ? "available" : "sold out"}`, ll.multi.available);
    if (ll && ll.premier) row("Premier Pass", `${ll.premier.price} · ${ll.premier.available ? "available" : "sold out"}`, ll.premier.available);
    const singles = new Map();
    (ll ? ll.single : []).forEach(x => singles.set(norm(x.name), { name: x.name, price: x.price, ok: x.available, t: null }));
    liveSingle.forEach(r => { const k = norm(r.name), o = singles.get(k) || { name: r.name };
      singles.set(k, { ...o, price: r.llp.price || o.price, ok: r.llp.s === "AVAILABLE", t: r.llp.t }); });
    singles.forEach(x => row(`Single Pass: ${x.name}`, `${x.price || ""}${x.price ? " · " : ""}${x.ok ? (x.t ? "return " + parkTime(new Date(x.t)) : "available") : "sold out"}`, x.ok));
    const full = d.rides.filter(r => open(r) && r.ll && r.ll.s === "TEMPORARILY_FULL").length, offered = d.rides.filter(r => open(r) && r.ll && (r.ll.s === "AVAILABLE" || r.ll.s === "TEMPORARILY_FULL")).length;
    sec.appendChild(el("p", "today-note", "Prices are per person."));
    box.appendChild(sec);
  }
  // Early Entry
  const now = Date.now(), ee = d.rides.filter(r => r.hrs && r.hrs.ee && now < r.hrs.ee[1]);
  if (ee.length) {
    any = true;
    const sec = el("div", "today-sec"), w = ee[0].hrs.ee;
    sec.appendChild(el("h4", "", `🌅 Early Entry ${parkTime(new Date(w[0]))}–${parkTime(new Date(w[1]))} (resort guests)`));
    sec.appendChild(el("p", "today-note", ee.map(r => r.name).join(", ")));
    box.appendChild(sec);
  }
  // down now, back up today, refurbishments
  const down = d.rides.filter(r => r.status === "DOWN");
  if (down.length) {
    any = true;
    const sec = el("div", "today-sec"); sec.appendChild(el("h4", "", `🛠️ Down right now (${down.length})`));
    down.forEach(r => { const row = el("div", "today-row"); row.append(el("span", "", r.name), el("b", "sold", downText(r).replace(/^Down /, ""))); row.appendChild(watchBtn(park, r)); sec.appendChild(row); });
    box.appendChild(sec);
  }
  const back = downLog.date === dateKey(new Date()) ? downLog.back.filter(x => x.park === park.id).slice(0, 5) : [];
  if (back.length) {
    any = true;
    const sec = el("div", "today-sec"); sec.appendChild(el("h4", "", "✅ Back up today"));
    back.forEach(x => { const row = el("div", "today-row"); row.append(el("span", "", x.name), el("b", "avail", `${parkTime(new Date(x.at))} · was down ${durText(Math.max(1, Math.round((x.at - x.since) / 60e3)))}`)); sec.appendChild(row); });
    box.appendChild(sec);
  }
  const refurb = d.rides.filter(r => r.status === "REFURBISHMENT");
  if (refurb.length) { any = true; const sec = el("div", "today-sec"); sec.appendChild(el("h4", "", "🚧 Closed for refurbishment")); sec.appendChild(el("p", "today-note", refurb.map(r => r.name).join(", "))); box.appendChild(sec); }
  return any ? box : null;
}


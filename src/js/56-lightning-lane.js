/* ---------- Lightning Lane demand ----------
   1. Live booking: for every open ride selling Lightning Lane (Multi Pass or Single Pass), sold out = 100%; otherwise how
      far away the next return time is (3 hours or more = 100%). Headliners count double (top 10) or 1.5× (top 25).
      Everything books up near closing, so in the last three hours the live signal counts for less (a fifth at closing).
   2. Disney's pricing: Disney prices Multi Pass, Premier Pass and each Single Pass per day by expected demand. Where a
      day's prices sit among all the days posted ahead (cheapest = 0, priciest = 100), nudged up by Single Passes that have
      already sold out, is Disney's own forecast for that day. It works before the park opens, and for days ahead. */
function llDays(park) {   // "YYYY-MM-DD" -> { multi, premier, single: {name: price}, sold, singles } for today and later
  const out = {}, today = dateKey(new Date());
  Object.keys(sched).forEach(k => {
    if (!k.startsWith(park.id + "|") || !sched[k].days) return;
    Object.entries(sched[k].days).forEach(([date, list]) => {
      if (date < today) return;
      list.forEach(e => (e.purchases || []).forEach(x => {
        const amt = x && x.price && typeof x.price.amount === "number" ? x.price.amount / 100 : null;
        if (amt === null || !x.name) return;
        const o = out[date] = out[date] || { single: {}, sold: 0, singles: 0 };
        if (/multi pass/i.test(x.name)) o.multi = amt;
        else if (/premier/i.test(x.name)) o.premier = amt;
        else if (x.type === "ATTRACTION" && !(x.name in o.single)) { o.single[x.name] = amt; o.singles++; if (x.available === false) o.sold++; }
      }));
    });
  });
  return out;
}
function llPriceDemand(park, date) {
  const days = llDays(park), d = days[date], all = Object.values(days);
  if (!d || all.length < 5) return null;         // too few days posted to know what counts as cheap or pricey
  const pos = get => {
    const v = get(d); if (typeof v !== "number") return null;
    const vals = all.map(get).filter(x => typeof x === "number");
    const lo = Math.min(...vals), hi = Math.max(...vals);
    return vals.length < 5 || hi - lo < 0.5 ? null : (v - lo) / (hi - lo);
  };
  const parts = [], m = pos(x => x.multi), pr = pos(x => x.premier);
  if (m !== null) parts.push([m, 0.5]);
  if (pr !== null) parts.push([pr, 0.3]);
  const sp = Object.keys(d.single).map(n => pos(x => x.single[n])).filter(x => x !== null);
  if (sp.length) parts.push([mean(sp), 0.2]);
  if (!parts.length && !d.singles) return null;
  let score = parts.length ? parts.reduce((a, [v, w]) => a + v * w, 0) / parts.reduce((a, [, w]) => a + w, 0) : 0.5;
  if (d.singles) score = 0.75 * score + 0.25 * (d.sold / d.singles);   // Single Passes already gone push it up
  const mv = all.map(x => x.multi).filter(x => typeof x === "number");
  return { score: clamp01(score), multi: d.multi, lo: mv.length ? Math.min(...mv) : null, hi: mv.length ? Math.max(...mv) : null,
    sold: d.sold, singles: d.singles, days: all.length };
}
// Disney's forecast in words. It is relative to the coming weeks, not an absolute crowd level.
const demandWord = v => v < 0.2 ? "quieter than usual" : v < 0.45 ? "about typical" : v < 0.75 ? "busier than usual" : "one of the busiest days ahead";
function llLive(park, d, now) {
  const clk = typeof parkClock === "function" ? parkClock(park, now) : null;
  const left = clk && clk.closes > now ? clk.closes - now : null;
  let sw = 0, sv = 0, full = 0, n = 0, aheadSum = 0, aheadN = 0;
  d.rides.forEach(r => {
    if (r.status !== "OPERATING") return;
    const w = r.rank && r.rank <= 10 ? 2 : r.rank && r.rank <= 25 ? 1.5 : 1;   // headliners say the most about the day
    [r.ll, r.llp].forEach(x => {
      if (!x || (x.s !== "AVAILABLE" && x.s !== "TEMPORARILY_FULL")) return;
      let v; n++;
      if (x.s === "TEMPORARILY_FULL") { v = 1; full++; }
      else if (x.t === null) v = 0.2;
      else {
        const ahead = Math.max(0, x.t - now); aheadSum += ahead; aheadN++;
        v = clamp01(ahead / (3 * 3600e3));
      }
      sv += v * w; sw += w;
    });
  });
  if (n < 3) return null;
  // Near closing almost everything is sold out or returning soon whatever the crowd, so trust the live signal less
  // in the last three hours (down to a fifth at closing) and lean on the rides and Disney's pricing instead.
  return { score: sv / sw, trust: left ? Math.max(0.2, clamp01(left / (3 * 3600e3))) : 1, full, n, aheadMin: aheadN ? Math.round(aheadSum / aheadN / 60e3) : null };
}
const CROWD_W = { rides: 0.50, ll: 0.30, dine: 0.20 };
const CROWD_COLORS = ["#2e8b57", "#6a9f2b", "#a86f00", "#d1661a", "#c23b32"];   // same order as the bands
const CROWD_BANDS = [[25, "Light", 0], [45, "Moderate", 1], [62, "Busy", 2], [80, "Very busy", 3], [101, "Packed", 4]];
const clamp01 = x => Math.max(0, Math.min(1, x));
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
function crowdBand(v) { return CROWD_BANDS.find(b => v < b[0]); }
function parkCrowd(d, now, park) {
  if (!d) return null;
  const up = d.rides.filter(r => r.status === "OPERATING");
  const timed = up.filter(r => typeof r.wait === "number");
  if (timed.length < 3) return null;   // closed, or too little data to say anything
  const top = timed.filter(r => r.rank).sort((a, b) => a.rank - b.rank).slice(0, 10);
  const all = clamp01((mean(timed.map(r => r.wait)) - 10) / 60);
  const rides = top.length >= 3 ? 0.4 * all + 0.6 * clamp01((mean(top.map(r => r.wait)) - 15) / 75) : all;
  const parts = { rides: Math.round(rides * 100) };
  // Lightning Lane: live booking (70%, less in the last two hours) blended with Disney's pricing for today (30%)
  const live = park ? llLive(park, d, now) : null, price = park ? llPriceDemand(park, dateKey(new Date(now))) : null;
  if (live || price) {
    const lw = live ? 0.7 * live.trust : 0, pw = price ? 0.3 : 0;
    parts.ll = Math.round(100 * ((live ? lw * live.score : 0) + (price ? pw * price.score : 0)) / (lw + pw));
  }
  // Dining: restaurants that post walk-up times (party of 2)
  const din = d.dining.filter(r => r.status === "OPERATING" && Object.keys(r.avail || {}).length);
  if (din.length >= 3) parts.dine = Math.round(mean(din.map(r => typeof r.avail[2] === "number" ? clamp01(r.avail[2] / 90) : 1)) * 100);
  let w = 0, sum = 0;
  Object.keys(parts).forEach(k => { const cw = CROWD_W[k] * (k === "ll" && live ? 0.5 + 0.5 * live.trust : 1); w += cw; sum += cw * parts[k]; });
  return { score: Math.round(sum / w), parts, llLive: live, llPrice: price, n: { rides: timed.length, ll: live ? live.n : 0, dine: din.length } };
}
// The crowd index for a park that is open to day guests right now. After closing (and on party nights after the
// day closes) rides keep posting waits, but the park is closed for a day ticket, so there is no index.
function parkCrowdNow(park, now) {
  now = now || Date.now();
  const clk = typeof parkClock === "function" ? parkClock(park, now) : null;
  if (clk && (clk.after || clk.none)) return null;
  return parkCrowd(data[park.id], now, park);
}
// Small colored crowd pill for a park ("👥 68"), or null while the park isn't posting waits. Used on every page that shows a park.
function crowdPill(park, now) {
  const cr = parkCrowdNow(park, now);
  if (!cr) return null;
  const b = crowdBand(cr.score), pill = el("span", "hci hci" + b[2], `👥${cr.score}`);
  pill.title = `Crowd index ${cr.score} of 100: ${b[1].toLowerCase()} right now`;
  pill.setAttribute("aria-label", pill.title);
  pill.setAttribute("role", "img");
  return pill;
}
// The park page's crowd card: score, bar, the three signals and what is driving them.
function crowdCard(park) {
  const d = data[park.id], now = Date.now(), cr = parkCrowdNow(park, now);
  const box = el("section", "ci ci-park"); box.setAttribute("aria-label", `Crowd index for ${park.name}`);
  const head = el("div", "ci-top");
  if (!cr) {
    const t = el("div"); t.appendChild(el("h2", "", "Crowd index"));
    const fc = d && llPriceDemand(park, dateKey(new Date())), k0 = parkClock(park, now);
    if (fc && !(k0 && (k0.after || k0.none))) {
      t.appendChild(el("div", "ci-lab", `Today looks ${demandWord(fc.score)}`));
      t.appendChild(el("div", "ci-sub", "A forecast from Disney’s Lightning Lane demand. The live index starts when rides open."));
      head.appendChild(t); box.appendChild(head); return box;
    }
    const clk = parkClock(park, now), shut = clk && (clk.after || clk.none);
    t.appendChild(el("div", "ci-sub", !d ? "Loading…" : shut ? `${park.name} is closed for the day. The index returns when it opens.`
      : `${park.name} isn’t posting ride waits right now, so there’s nothing to measure. It returns when rides open.`));
    head.appendChild(t); box.appendChild(head); return box;
  }
  const b = crowdBand(cr.score);
  const sc = el("div", "ci-score"); sc.innerHTML = `${cr.score}<small>of 100</small>`;
  sc.style.borderColor = CROWD_COLORS[b[2]];
  const t = el("div"); t.appendChild(el("h2", "", "Crowd index"));
  t.appendChild(el("div", "ci-lab", `${b[1]} right now`));
  const drv = crowdDriver(cr); if (drv) t.appendChild(el("div", "ci-sub", drv));
  head.append(sc, t); box.appendChild(head);
  const bar = el("div", "ci-bar"); const i = el("i"); i.style.width = Math.max(3, cr.score) + "%"; i.style.background = CROWD_COLORS[b[2]]; bar.appendChild(i); box.appendChild(bar);
  // what is driving it
  const why = el("div", "ci-why");
  const long = d.rides.filter(r => r.status === "OPERATING" && typeof r.wait === "number").sort((a, z) => z.wait - a.wait).slice(0, 3);
  if (long.length) why.appendChild(el("div", "", "Longest waits: " + long.map(r => `${r.name} ${r.wait}\u00a0min`).join(", ")));
  if (cr.llLive) { const f = cr.llLive.full / cr.llLive.n;
    why.appendChild(el("div", "", f >= 0.5 ? "Lightning Lane: most rides sold out for now" : f >= 0.2 ? "Lightning Lane: filling up" : "Lightning Lane: plenty left")); }
  const downN = d.rides.filter(r => r.status === "DOWN").length;
  if (downN) why.appendChild(el("div", "", `${downN} ride${downN === 1 ? " is" : "s are"} down right now`));
  if (feedStale(park)) why.appendChild(el("div", "today-warn", `⚠️ Live data hasn’t changed in ${durText(feedAgeMin(park))}, so this may be out of date.`));
  box.appendChild(why);
  const go = el("a", "ci-go", "Should I go? →"); go.href = "#go"; box.appendChild(go);
  return box;
}
// What's mostly behind a busy score, in words (nothing when it's quiet).
function crowdDriver(c) {
  if (c.score < 45) return "";
  const worst = Object.keys(c.parts).sort((x, z) => c.parts[z] - c.parts[x])[0];
  return { rides: "Mostly long ride waits", ll: "Lightning Lanes filling up", dine: "Long waits for walk-up tables" }[worst] || "";
}
function crowdSection() {
  const now = Date.now(), box = el("section", "ci");
  box.setAttribute("aria-label", "Crowd index");
  const rows = PARKS.map(p => ({ p, c: parkCrowdNow(p, now) }));
  const open = rows.filter(x => x.c);
  const head = el("div", "ci-top");
  if (open.length) {
    const avg = Math.round(mean(open.map(x => x.c.score))), b = crowdBand(avg);
    const sc = el("div", "ci-score"); sc.innerHTML = `${avg}<small>of 100</small>`;
    sc.style.borderColor = CROWD_COLORS[b[2]];
    head.appendChild(sc);
    const t = el("div"); t.appendChild(el("h2", "", "Crowd index"));
    t.appendChild(el("div", "ci-lab", `${b[1]} across ${open.length === 1 ? "the open park" : open.length + " open parks"}`));
    t.appendChild(el("div", "ci-sub", "Live ride waits, Lightning Lane and walk-up dining"));
    head.appendChild(t);
  } else {
    const t = el("div"); t.appendChild(el("h2", "", "Crowd index"));
    const shut = PARKS.every(p => { const k = parkClock(p, now); return k && (k.after || k.none); });
    const soon = !shut && PARKS.some(p => { const k = parkClock(p, now); return k && k.before && llPriceDemand(p, dateKey(new Date(now))); });
    t.appendChild(el("div", "ci-sub", !PARKS.some(p => data[p.id]) ? "Loading…" : shut ? "All four parks are closed for the day. The index returns when they open."
      : soon ? "The parks open later today. Until rides post waits, each park shows Disney’s forecast from its Lightning Lane prices."
      : "The parks aren’t posting waits right now, so there is nothing to measure. It returns when rides open."));
    head.appendChild(t);
  }
  box.appendChild(head);
  const ul = el("ul", "ci-rows");
  rows.forEach(({ p, c }) => {
    const li = el("li", "ci-row"), a = el("a"); a.href = "#" + p.slug;
    if (!c) {
      const k = parkClock(p, now), fc = !(k && (k.after || k.none)) && llPriceDemand(p, dateKey(new Date(now)));
      const l = el("div", "ci-line"); l.append(el("span", "", p.name), el("span", "", k && (k.after || k.none) ? "Closed for the day"
        : fc ? `${k && k.before ? "Opens " + parkTime(new Date(k.opens)) + " · " : ""}forecast ${demandWord(fc.score).replace("one of the busiest days ahead", "very busy")}` : "No waits posted"));
      a.appendChild(l);
    } else {
      const b = crowdBand(c.score); li.classList.add("c" + b[2]);
      const l = el("div", "ci-line"); l.append(el("span", "", p.name), el("span", "", `${c.score} · ${b[1]}`));
      const bar = el("div", "ci-bar"); const i = el("i"); i.style.width = Math.max(3, c.score) + "%"; bar.appendChild(i);
      a.append(l, bar);
      const drv = crowdDriver(c); if (drv) a.appendChild(el("div", "ci-parts", drv));
    }
    li.appendChild(a); ul.appendChild(li);
  });
  box.appendChild(ul);
  const dt = el("details"); dt.appendChild(el("summary", "", "How the crowd index works"));
  dt.appendChild(el("p", "", "Each park gets 0 (empty) to 100 (packed) from three signals. Rides count 50%: the average standby wait of every open ride, blended with the 10 most popular rides. Lightning Lane counts 30%: how much of the rest of the day is already booked (sold-out rides, and how far away the next return times are, with headliners counting most), blended with Disney’s own price for today’s Lightning Lanes. Disney charges more on days it expects to be busy, so where today’s price sits among the coming weeks is its forecast. Dining counts 20%: walk-up waits for a party of 2 at restaurants that post them, with no table counting as full. If a signal isn’t available the others share its weight."));
  dt.appendChild(el("p", "", "It measures right now, not the whole day, and compares waits with fixed scales, not each ride’s normal wait. Tap a park for its rides."));
  box.appendChild(dt);
  return box;
}
function renderGlance() {
  const out = $("out");
  out.innerHTML = "";
  if (failedBanner(out)) return;
  out.appendChild(crowdSection());
  out.appendChild(el("h2", "eyebrow", "Parks right now"));
  const g = el("div", "grid");
  PARKS.forEach(p => g.appendChild(parkCard(p)));
  out.appendChild(g);
}


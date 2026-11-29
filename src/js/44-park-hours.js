/* ---------- park tiles (Today) ----------
   One tile per park: crowd level and word (live-tuned while the park is open, a forecast otherwise), hours with a
   closing countdown, party / Early Entry badges. The best park right now carries a star. Each tile opens its park. */
function renderHours() {
  const box = $("hours");
  box.innerHTML = "";
  const hb = hereBanner(null); if (hb) box.appendChild(hb);   // "You're in …" sits at the top of the park tiles
  const today = dateKey(new Date());
  box.appendChild(secHead("Parks today", "Calendar", "#calendar"));
  // When every park failed (usually no signal) say it once instead of repeating it in four tiles.
  const recs = PARKS.map(p => monthRec(p.id, today));
  if (recs.every(r => r && !r.days && r.err)) { box.appendChild(msgBox("Park hours are unavailable right now. They’ll load on the next refresh.", "err")); return; }
  let best = null;
  try { const b = bestParkNow(); if (b.bp && b.bp.pick && !b.planning) best = b.bp.pick; } catch (e) { /* no pick yet */ }
  const g = el("div", "ptiles");
  PARKS.forEach(p => g.appendChild(parkTile(p, today, best)));
  box.appendChild(g);
}
function parkTile(p, today, best) {
  const a = el("a", "ptile"); a.href = "#" + p.slug; a.style.setProperty("--pk", `var(--${p.key})`);
  const head = el("div", "pt-head");
  head.appendChild(el("span", "pt-name", p.name));
  a.appendChild(head);
  const rec = monthRec(p.id, today), s = schedFor(p, today);
  if (s === undefined) {
    a.classList.add("is-loading");
    a.appendChild(el("div", "pt-status", rec && rec.err ? "Hours unavailable" : "Loading hours…"));
    return a;
  }
  if (s === null) {
    a.classList.add("is-closed");
    a.appendChild(el("div", "pt-closed", "Closed today"));
    a.setAttribute("aria-label", `${p.name}: closed today`);
    return a;
  }
  const c = crowdToday(p), st = parkStatus(s);
  if (p.key === best) { a.classList.add("is-best"); const star = el("span", "pt-best"); star.appendChild(icon("star")); star.appendChild(el("span", "sr", "Best park right now")); head.appendChild(star); }
  const lv = el("div", "pt-level");
  lv.appendChild(levelChip(c.level, c.word));
  a.appendChild(lv);
  a.appendChild(el("div", "pt-hours", hoursLine(s)));
  const sl = el("div", "pt-status " + st.cls);
  sl.appendChild(el("span", "", st.text));
  a.appendChild(sl);
  const foot = el("div", "pt-foot");
  foot.appendChild(el("span", "tag " + (c.live ? "live" : "fc"), c.live ? "Live" : "Forecast"));
  dayBadges(p, today, c.fc).filter(b => b[0] !== "ee").forEach(([k, t]) => foot.appendChild(el("span", "day-badge b-" + k, t)));
  a.appendChild(foot);
  a.setAttribute("aria-label", `${p.name}: crowd level ${c.level} of 10, ${c.word.toLowerCase()}${c.live ? ", tuned to today’s waits" : ", forecast"}. ${hoursLine(s)}. ${st.text}.${p.key === best ? " Best park right now." : ""}`);
  return a;
}

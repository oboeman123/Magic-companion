/* ---------- park hours (main page) ---------- */
function renderHours() {
  const box = $("hours");
  box.innerHTML = "";
  const hb = hereBanner(null); if (hb) box.appendChild(hb);   // "You're in …" sits at the top of the main page
  box.appendChild(el("h2", "eyebrow", "Park hours today"));
  const today = dateKey(new Date()), tomorrow = addDays(today, 1);
  // When every park failed (usually no signal) say it once instead of repeating the same paragraph in four cards.
  const recs = PARKS.map(p => monthRec(p.id, today));
  if (recs.every(r => r && !r.days && r.err)) { box.appendChild(el("div", "msg", "Park hours unavailable: " + recs[0].err)); return; }
  const g = el("div", "hgrid");
  PARKS.forEach(p => {
    const c = el("a", "hcard");          // each park's hours box opens that park too
    c.href = "#" + p.slug;
    const pn = el("div", "pn", p.name);
    const pill = crowdPill(p);   // today’s crowd level 1-10 (MC.crowd, live-tuned while the park is open)
    if (pill) pn.appendChild(pill);
    c.appendChild(pn);
    const rec = monthRec(p.id, today);
    if (!rec || (!rec.days && !rec.err)) { c.appendChild(el("div", "ex", "Loading…")); g.appendChild(c); return; }
    if (!rec.days) { c.appendChild(el("div", "ex", "Hours unavailable: " + rec.err)); g.appendChild(c); return; }
    const h = hoursFor(rec.days[today]);
    if (!h.op) {
      c.appendChild(el("div", "hr", rec.days[today] ? "Closed" : "No hours posted"));
    } else {
      const now = Date.now(), open = new Date(h.op.openingTime).getTime(), close = new Date(h.op.closingTime).getTime();
      c.appendChild(el("div", "hr", rangeText(h.op)));
      c.appendChild(el("div", "st " + (now < open ? "s" : now < close ? "o" : "c"),
        now < open ? "Opens later today" : now < close ? "Open now" : "Closed for the day"));
    }
    h.extra.forEach(e => {
      const x = el("div", "ex");
      x.appendChild(el("b", "", extraLabel(e) + " "));
      x.appendChild(document.createTextNode(rangeText(e)));
      c.appendChild(x);
    });
    const trec = monthRec(p.id, tomorrow);
    if (trec && trec.days) {
      const th = hoursFor(trec.days[tomorrow]);
      c.appendChild(el("div", "tm", "Tomorrow: " + (th.op ? rangeText(th.op) : trec.days[tomorrow] ? "Closed" : "Not posted")));
    }
    g.appendChild(c);
  });
  box.appendChild(g);
}


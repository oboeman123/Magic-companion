/* ---------- restaurant detail sheet ---------- */
let sheetOpen = false, sheetOpener = null, sheetSeq = 0;
// Shared by the ride and restaurant sheets (this block used to be copied into both).
function showSheet(opener) {
  sheetOpener = opener;
  $("sheetBack").hidden = false;
  $("sheet").hidden = false;
  $("sheet").scrollTop = 0;
  document.body.style.overflow = "hidden";
  if (!sheetOpen) { try { history.pushState({ sheet: 1 }, ""); } catch (e) { /* not available */ } }
  sheetOpen = true;
  $("sheetClose").focus();
}
const webSearch = q => "https://www.google.com/search?q=" + encodeURIComponent(q);
// Big tappable action rows: [icon] label / sub-line [trailing icon]. actBtn opens an outside page, actButton runs fn.
function actText(label, sub) { const t = el("span"); t.appendChild(el("span", "al", label)); if (sub) t.appendChild(el("span", "as", sub)); return t; }
function actBtn(href, label, sub, primary, ic) {
  const a = el("a", "act" + (primary ? " primary" : ""));
  a.href = href; a.target = "_blank"; a.rel = "noopener";
  a.append(icon(ic || "external"), actText(label, sub), icon("external"));
  return a;
}
function actButton(label, sub, ic, fn, primary) {
  const b = el("button", "act" + (primary ? " primary" : "")); b.type = "button";
  b.append(icon(ic), actText(label, sub), icon("chev"));
  b.addEventListener("click", () => fn(b));
  return b;
}
// Disney's menu for this restaurant, saved in the page by dining_refresh.py. Meal periods are tabs; prices are before tax.
const menuCheckedFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ });
let lastPeriod = "";   // keep "Dinner" selected when hopping between restaurants
function menuSection(park, r, m, src) {
  const sec = el("section", "menu");
  if (m === undefined) m = menuFor(park, r);
  sec.id = "sheetMenu";
  if (!m || !m.periods.length) {
    sec.appendChild(el("p", "note", "Disney doesn’t list a menu for this restaurant right now."));
    return sec;
  }
  const tabs = el("div", "menu-tabs"), list = el("div", "menu-list");
  tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "Meal period");
  const show = i => {
    lastPeriod = m.periods[i][0];
    [...tabs.children].forEach((b, j) => b.setAttribute("aria-selected", String(i === j)));
    list.innerHTML = "";
    m.periods[i][1].forEach(n => {
      const [name, items] = m.sections[n] || ["", []];
      if (name) list.appendChild(el("h4", "menu-group", name));
      items.forEach(([title, price, desc]) => {
        const row = el("div", "menu-item"), top = el("div", "menu-top");
        top.appendChild(el("span", "menu-name", title));
        if (price) top.appendChild(el("span", "menu-price", price));
        row.appendChild(top);
        if (desc) row.appendChild(el("div", "menu-desc", desc));
        list.appendChild(row);
      });
    });
  };
  let first = Math.max(0, m.periods.findIndex(p => p[0] === lastPeriod));
  if (m.periods.length > 1) {
    m.periods.forEach((p, i) => {
      const b = el("button", "menu-tab", p[0]); b.type = "button"; b.setAttribute("role", "tab");
      b.onclick = () => show(i);
      tabs.appendChild(b);
    });
    sec.appendChild(tabs);
  } else sec.appendChild(el("div", "menu-period", m.periods[0][0]));
  sec.appendChild(list);
  show(first);
  const when = DINING.checked ? new Date(DINING.checked) : null;
  const old = when && Date.now() - when.getTime() > 2 * 864e5;
  const note = el("p", "note", (when ? `From ${src === "TouringPlans" ? "TouringPlans’ menu pages" : "Disney’s menu"}, checked ${menuCheckedFmt.format(when)}. ` : "") +
    (old ? "This copy is more than two days old, so items and prices may have changed. " : "") + "Prices are before tax and can change.");
  if (m.page) { note.appendChild(document.createTextNode(" ")); const a = el("a", "", `See the full menu on ${src === "TouringPlans" ? "TouringPlans" : "Disney’s site"}`); a.href = m.page; a.target = "_blank"; a.rel = "noopener"; note.appendChild(a); }
  sec.appendChild(note);
  return sec;
}
// Per-restaurant page content (Disney photos and description, TouringPlans facts and menus), saved by dining_refresh.py.
function restFor(park, r) {
  const e = diningEntry(park, r);
  if (!e || !e.f) return null;
  const store = blobSync("restData");
  return (store && store[e.f]) || null;
}
const restDirTried = new Set();
function findRest(id) {
  for (const p of PARKS) {
    const d = data[p.id]; if (!d) continue;
    const r = d.dining.find(x => x.id === id); if (r) return { park: p, r };
  }
  for (const p of PARKS) {
    const d = directory[p.id]; if (!d) continue;
    const r = (d.dining || []).find(x => x.id === id); if (r) return { park: p, r: { avail: {}, hours: [], status: "", ...r } };
  }
  return null;
}
// iPhone/iPad: Disney's own site opens the app with the "mdx://" link (its attraction pages carry
// mdx://finder/home?section=eventsandtours&resultStyle=map), so the app registers that scheme. Disney publishes no format
// for a particular restaurant, so this launches the app only. There is no App Store fallback: if nothing opens, say so.
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const MDX_SCHEME = "mdx://";
function launchMDX(note) {
  note.hidden = true;
  let left = false;
  const gone = () => { left = true; };
  document.addEventListener("visibilitychange", gone, { once: true });
  window.addEventListener("pagehide", gone, { once: true });
  window.addEventListener("blur", gone, { once: true });
  location.href = MDX_SCHEME;
  setTimeout(() => {
    document.removeEventListener("visibilitychange", gone); window.removeEventListener("pagehide", gone); window.removeEventListener("blur", gone);
    if (!left && !document.hidden) { note.textContent = "My Disney Experience didn’t open. Make sure the app is installed on this phone."; note.hidden = false; }
  }, 1800);
}
// live walk-up waits by party size (its own function so a refresh can swap just this card)
function restWaitCard(park, r) {
  const size = +$("party").value || 2;
  const wc = el("section", "card rp-card"); wc.id = "rpWait"; wc.appendChild(el("h3", "", "Walk-up wait by party size"));
  const g = el("div", "sizes"); let any = false;
  for (let n = 1; n <= 8; n++) {
    const w = typeof (r.avail || {})[n] === "number" ? r.avail[n] : null, ok = r.status === "OPERATING" && w !== null;
    if (ok) any = true;
    const c = el("div", "sz" + (ok ? " w-" + waitBand(w) : " off") + (n === size ? " cur" : ""));
    c.appendChild(el("span", "sn", String(n))); c.appendChild(el("span", "sw", ok ? `${w}` : "–")); g.appendChild(c);
  }
  wc.appendChild(el("div", "sz-key", "Guests")); wc.appendChild(g);
  wc.appendChild(el("p", "note", any ? `Live estimates for a table without a reservation${fetchedAt ? ", as of " + clock(fetchedAt) : ""}. This is not reservation availability.`
    : r.status && r.status !== "OPERATING" ? "Not operating right now." : "This restaurant isn’t posting walk-up times right now."));
  return wc;
}
function renderRestPage() {
  const out = $("out"); out.innerHTML = "";
  const id = safeDecode(location.hash.slice(3));
  const root = el("div", "rp"); out.appendChild(root);
  if (!restBlobsReady()) {             // published site: photos, details and menus are in separate files
    const msg = msgBox("Loading restaurant details…", "loading"); root.appendChild(msg);
    const want = location.hash;
    Promise.all(REST_BLOBS.map(blobLoad)).then(res => {
      if (location.hash !== want) return;
      if (res.every(Boolean)) renderRestPage();
      else msg.replaceWith(msgBox("Couldn’t load the restaurant details. Check your connection and tap refresh.", "err"));
    });
    return;
  }
  const found = findRest(id);
  if (!found) {
    // Quick-service places are only in the park directories, which load with a park page. Fetch them once, then retry.
    if (PARKS.some(p => data[p.id]) && PARKS.some(p => !directory[p.id]) && !restDirTried.has(id)) {
      restDirTried.add(id);
      root.appendChild(msgBox("Loading…", "loading"));
      const want = location.hash;
      Promise.all(PARKS.map(ensureDirectory)).then(() => { if (location.hash === want) renderRestPage(); });
      return;
    }
    root.appendChild(PARKS.some(p => data[p.id]) ? msgBox("That restaurant isn’t in today’s listings.") : msgBox("Loading…", "loading"));
    return;
  }
  const { park, r } = found, rd = restFor(park, r) || {}, tp = tpFor(park.id, r.name), tpx = rd.tp || {};
  const size = +$("party").value || 2;
  setPageTitle(r.name); $("pageTitle").textContent = "Restaurant";

  // photos from Disney’s own restaurant page
  const hero = el("div", "rp-hero");
  if (rd.img && rd.img.length) {
    const gal = el("div", "rp-gal"); gal.setAttribute("role", "group"); gal.setAttribute("aria-label", `Photos of ${r.name}`);
    rd.img.forEach((u, i) => {
      const im = el("img"); im.src = u; im.alt = `${r.name}, photo ${i + 1} of ${rd.img.length}`;
      im.loading = i ? "lazy" : "eager"; im.referrerPolicy = "no-referrer";
      im.onerror = () => { im.remove(); };
      gal.appendChild(im);
    });
    hero.appendChild(gal);
    if (rd.img.length > 1) {
      const dots = el("div", "rp-dots"); rd.img.forEach((_, i) => dots.appendChild(el("i", i ? "" : "on")));
      gal.addEventListener("scroll", debounce(() => {
        const i = Math.round(gal.scrollLeft / Math.max(1, gal.clientWidth));
        [...dots.children].forEach((d, j) => d.classList.toggle("on", i === j));
      }, 40));
      hero.appendChild(dots);
    }
  }
  root.appendChild(hero);

  const head = el("div", "rp-head");
  head.appendChild(el("h2", "rp-title", r.name));
  const sub = el("div", "rp-sub");
  sub.appendChild(el("span", "pk-code", park.code));
  if (r.status) sub.appendChild(el("span", "", statusText(r.status)));
  if (tpx.rank) sub.appendChild(el("span", "", tpx.rank.charAt(0).toUpperCase() + tpx.rank.slice(1)));
  if (tp) sub.appendChild(el("span", "rate" + (LV[tp.l] >= 2 ? "" : LV[tp.l] >= 0 ? " m" : " h"), tp.p + "% liked"));
  const rpill = crowdPill(park);
  if (rpill) { rpill.title = `${park.name} ` + rpill.title.charAt(0).toLowerCase() + rpill.title.slice(1); sub.appendChild(rpill); }
  head.appendChild(sub);
  root.appendChild(head);
  // like a native large title: the name moves into the top bar once its heading scrolls under it
  if ("IntersectionObserver" in window) {
    const want = location.hash, h2 = head.firstChild;
    const io = new IntersectionObserver(([e]) => {
      if (location.hash !== want || !document.contains(h2)) { io.disconnect(); return; }
      $("pageTitle").textContent = e.isIntersecting || e.boundingClientRect.top > 0 ? "Restaurant" : r.name;
    }, { rootMargin: `-${Math.round($("topbar").getBoundingClientRect().height)}px 0px 0px 0px` });
    io.observe(h2);
  } else $("pageTitle").textContent = r.name;

  // open in My Disney Experience / Disney's site
  const ent = diningEntry(park, r), cta = el("div", "rp-cta acts");
  if (isAndroid) {
    const app = el("a", "act primary");
    app.href = mdxHref(disneyDiningUrl(park, r));
    app.append(icon("phone"), actText("Open in My Disney Experience", "Opens this restaurant in the app if it’s installed"), icon("external"));
    cta.appendChild(app);
  } else if (isIOS) {
    const miss = el("p", "note", ""); miss.hidden = true; miss.setAttribute("role", "status");
    cta.append(actButton("Open My Disney Experience", "Then search for this restaurant in Dining", "phone", () => launchMDX(miss), true), miss);
  }
  cta.appendChild(actBtn(disneyDiningUrl(park, r), "Disney’s page for this restaurant", ent && ent.p ? "Reservations, menu and hours on disneyworld.com" : `Not on Disney’s dining list · opens ${park.name} dining`, !isAndroid && !isIOS, "utensils"));
  cta.appendChild(actButton("Show on the park map", "Where it is, and how far a walk from you", "pin", b => openMap(park, r.id, b)));
  if (isIOS) {
    cta.appendChild(actButton("Copy restaurant name", "To paste into the app’s search", "copy", async cp => {
      try { await navigator.clipboard.writeText(r.name); cp.querySelector(".al").textContent = "Copied"; }
      catch (e) { cp.querySelector(".al").textContent = r.name; }
    }));
  }
  root.appendChild(cta);

  const blurb = tpx.blurb || rd.desc;
  if (blurb) {
    const c = el("section", "card rp-card"); c.appendChild(el("h3", "", "About"));
    c.appendChild(el("div", "", blurb));
    c.appendChild(el("p", "rp-src", tpx.blurb ? "From TouringPlans." : "From Disney."));
    root.appendChild(c);
  }

  root.appendChild(restWaitCard(park, r));

  // facts
  const facts = [];
  const today = dateKey(new Date());
  const hrs = (r.hours || []).filter(h => h && h.startTime && h.endTime && dateKey(new Date(h.startTime)) === today)
    .map(h => `${parkTime(new Date(h.startTime))} – ${parkTime(new Date(h.endTime))}`);
  if (hrs.length) facts.push(["Hours today", hrs.join(" · ")]);
  (tpx.facts || []).forEach(f => facts.push(f));
  (tpx.prices || []).forEach(f => facts.push(f));
  if (tpx.rating) facts.push(["Guest rating", tpx.rating]);
  if (facts.length) {
    const c = el("section", "card rp-card"); c.appendChild(el("h3", "", "Details"));
    const dl = el("dl", "rp-facts");
    facts.forEach(([k, v]) => { const d = el("div"); d.appendChild(el("dt", "", k)); d.appendChild(el("dd", "", v)); dl.appendChild(d); });
    c.appendChild(dl);
    c.appendChild(el("p", "rp-src", "Hours today are live; other details are from TouringPlans and can change."));
    root.appendChild(c);
  }

  // menus: TouringPlans first, Disney’s own as a second source
  const tpm = tpx.menu ? { sections: tpx.menu[0], periods: tpx.menu[1], page: tpx.url + "/menus" } : null;
  const dm = menuFor(park, r);
  const mc = el("section", "card rp-card"); mc.appendChild(el("h3", "", "Menu"));
  const host = el("div");
  const draw = which => { host.innerHTML = ""; host.appendChild(menuSection(park, r, which === "tp" ? tpm : dm, which === "tp" ? "TouringPlans" : "Disney")); };
  if (tpm && dm) {
    const tabs = el("div", "menu-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "Menu source");
    [["tp", "TouringPlans"], ["d", "Disney"]].forEach(([k, label], i) => {
      const b = el("button", "menu-tab", label); b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(i === 0));
      b.onclick = () => { [...tabs.children].forEach(x => x.setAttribute("aria-selected", String(x === b))); draw(k); };
      tabs.appendChild(b);
    });
    mc.appendChild(tabs);
  }
  mc.appendChild(host);
  draw(tpm ? "tp" : "d");
  root.appendChild(mc);

  // more links
  const more = el("section", "rp-more acts");
  if (tpx.url) more.appendChild(actBtn(tpx.url, "Read the TouringPlans review", "Tips, photos and reader ratings", false, "star"));
  more.appendChild(actBtn("https://disneyworld.disney.go.com/dining/" + park.slug + "/", `All ${park.name} dining`, "Every restaurant on Disney’s site", false, "utensils"));
  root.appendChild(more);
}
function closeSheet(fromPop) {
  if (!sheetOpen) return;
  sheetOpen = false;
  sheetSeq++;
  $("sheet").hidden = true;
  $("sheetBack").hidden = true;
  document.body.style.overflow = mapOpen ? "hidden" : "";
  if (!fromPop && history.state && history.state.sheet) { try { history.back(); } catch (e) { /* ignore */ } }
  if (sheetOpener && document.contains(sheetOpener)) sheetOpener.focus();
}
$("sheetClose").onclick = () => closeSheet();
// Drag the handle down to dismiss the sheet (phones). Short drags spring back.
(function sheetDrag() {
  const g = $("sheetGrab"), sh = $("sheet");
  let y0 = null, dy = 0;
  g.addEventListener("pointerdown", e => {
    if (window.innerWidth >= 700) return;
    y0 = e.clientY; dy = 0; sh.classList.add("dragging");
    try { g.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
  });
  g.addEventListener("pointermove", e => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
  const end = () => {
    if (y0 === null) return;
    y0 = null; sh.classList.remove("dragging"); sh.classList.add("settle");
    if (dy > 100) { sh.style.transform = "translateY(100%)"; setTimeout(() => { closeSheet(); sh.classList.remove("settle"); sh.style.transform = ""; }, 220); }
    else { sh.style.transform = ""; setTimeout(() => sh.classList.remove("settle"), 260); }
  };
  g.addEventListener("pointerup", end); g.addEventListener("pointercancel", end);
})();
$("sheetBack").onclick = () => closeSheet();
window.addEventListener("popstate", () => { if (sheetOpen) closeSheet(true); });
document.addEventListener("keydown", e => {
  if (!sheetOpen) return;
  if (e.key === "Escape") { closeSheet(); return; }
  if (e.key !== "Tab") return;
  const f = Array.from($("sheet").querySelectorAll("a[href],button:not([disabled])"));
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});


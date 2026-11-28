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
function actBtn(href, label, sub, primary) {
  const a = el("a", "act" + (primary ? " primary" : ""));
  a.href = href; a.target = "_blank"; a.rel = "noopener";
  a.appendChild(el("span", "al", label));
  if (sub) a.appendChild(el("span", "as", sub));
  return a;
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
  const wc = el("section", "rp-card"); wc.id = "rpWait"; wc.appendChild(el("h3", "", "Walk-up wait by party size"));
  const g = el("div", "sizes"); let any = false;
  for (let n = 1; n <= 8; n++) {
    const w = typeof (r.avail || {})[n] === "number" ? r.avail[n] : null, ok = r.status === "OPERATING" && w !== null;
    if (ok) any = true;
    const c = el("div", "sz " + (!ok ? "off" : w <= 15 ? "low" : w <= 45 ? "mid" : "high") + (n === size ? " cur" : ""));
    c.appendChild(el("span", "sn", n === 1 ? "1 guest" : `${n} guests`)); c.appendChild(el("span", "sw", ok ? `${w} min` : "–")); g.appendChild(c);
  }
  wc.appendChild(g);
  wc.appendChild(el("p", "note", any ? `Live estimates for a table without a reservation${fetchedAt ? ", as of " + clock(fetchedAt) : ""}. This is not reservation availability.`
    : r.status && r.status !== "OPERATING" ? "Not operating right now." : "This restaurant isn’t posting walk-up times right now."));
  return wc;
}
function renderRestPage() {
  const out = $("out"); out.innerHTML = "";
  const id = safeDecode(location.hash.slice(3));
  const back = el("a", "rp-back", "‹ All restaurants"); back.href = "#restaurants";
  const root = el("div", "rp"); root.appendChild(back); out.appendChild(root);
  if (!restBlobsReady()) {             // published site: photos, details and menus are in separate files
    const msg = el("div", "msg", "Loading restaurant details…"); root.appendChild(msg);
    const want = location.hash;
    Promise.all(REST_BLOBS.map(blobLoad)).then(res => {
      if (location.hash !== want) return;
      if (res.every(Boolean)) renderRestPage();
      else msg.textContent = "Couldn’t load the restaurant details. Check your connection and tap refresh.";
    });
    return;
  }
  const found = findRest(id);
  if (!found) {
    // Quick-service places are only in the park directories, which load with a park page. Fetch them once, then retry.
    if (PARKS.some(p => data[p.id]) && PARKS.some(p => !directory[p.id]) && !restDirTried.has(id)) {
      restDirTried.add(id);
      root.appendChild(el("div", "msg", "Loading…"));
      const want = location.hash;
      Promise.all(PARKS.map(ensureDirectory)).then(() => { if (location.hash === want) renderRestPage(); });
      return;
    }
    root.appendChild(el("div", "msg", PARKS.some(p => data[p.id]) ? "That restaurant isn’t in today’s listings." : "Loading…"));
    return;
  }
  const { park, r } = found, rd = restFor(park, r) || {}, tp = tpFor(park.id, r.name), tpx = rd.tp || {};
  const size = +$("party").value || 2;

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
  } else hero.appendChild(el("div", "rp-nophoto", "🍽️"));
  root.appendChild(hero);

  const head = el("div");
  head.appendChild(el("h2", "rp-title", r.name));
  const sub = el("div", "rp-sub", `${park.name}${r.status ? " · " + statusText(r.status) : ""}${tpx.rank ? " · " + tpx.rank.charAt(0).toUpperCase() + tpx.rank.slice(1) : ""}`);
  if (tp) sub.appendChild(el("span", "rate" + (LV[tp.l] >= 2 ? "" : LV[tp.l] >= 0 ? " m" : " h"), tp.p + "% liked"));
  const rpill = crowdPill(park);
  if (rpill) { rpill.title = `${park.name} ` + rpill.title.charAt(0).toLowerCase() + rpill.title.slice(1); sub.appendChild(document.createTextNode(" ")); sub.appendChild(rpill); }
  head.appendChild(sub);
  root.appendChild(head);

  // open in My Disney Experience / Disney's site
  const ent = diningEntry(park, r), cta = el("div", "rp-card rp-cta");
  if (isAndroid) {
    const app = el("a", "act primary");
    app.appendChild(el("span", "al", "Open in My Disney Experience app"));
    app.href = mdxHref(disneyDiningUrl(park, r));
    app.appendChild(el("span", "as", "Opens this restaurant in the app if it is installed, Disney’s site otherwise"));
    cta.appendChild(app);
  } else if (isIOS) {
    const app = el("button", "act primary"); app.type = "button";
    const miss = el("p", "note", ""); miss.hidden = true; miss.setAttribute("role", "status");
    app.appendChild(el("span", "al", "Open My Disney Experience app"));
    app.appendChild(el("span", "as", "Launches the app. Then search for this restaurant in its Dining section."));
    app.onclick = () => launchMDX(miss);
    cta.append(app, miss);
  }
  const web = actBtn(disneyDiningUrl(park, r), "Disney’s page for this restaurant", ent && ent.p ? "Reservations, menu and hours on disneyworld.com" : `Not on Disney’s dining list · opens ${park.name} dining`);
  cta.appendChild(web);
  const onMap = el("button", "act"); onMap.type = "button";
  onMap.appendChild(el("span", "al", "Show on the park map"));
  onMap.appendChild(el("span", "as", "Where it is, and how far a walk from you"));
  onMap.onclick = () => openMap(park, r.id, onMap);
  cta.appendChild(onMap);
  if (isIOS) {
    const cp = el("button", "act"); cp.type = "button";
    cp.appendChild(el("span", "al", "Copy restaurant name"));
    cp.appendChild(el("span", "as", "To paste into the app’s search, since Disney gives no way to open a specific restaurant."));
    cp.onclick = async () => {
      try { await navigator.clipboard.writeText(r.name); cp.querySelector(".al").textContent = "Copied"; }
      catch (e) { cp.querySelector(".al").textContent = r.name; }
    };
    cta.appendChild(cp);
  }
  root.appendChild(cta);

  const blurb = tpx.blurb || rd.desc;
  if (blurb) {
    const c = el("section", "rp-card"); c.appendChild(el("h3", "", "About"));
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
    const c = el("section", "rp-card"); c.appendChild(el("h3", "", "Details"));
    const dl = el("dl", "rp-facts");
    facts.forEach(([k, v]) => { const d = el("div"); d.appendChild(el("dt", "", k)); d.appendChild(el("dd", "", v)); dl.appendChild(d); });
    c.appendChild(dl);
    c.appendChild(el("p", "rp-src", "Hours today are live; other details are from TouringPlans and can change."));
    root.appendChild(c);
  }

  // menus: TouringPlans first, Disney’s own as a second source
  const tpm = tpx.menu ? { sections: tpx.menu[0], periods: tpx.menu[1], page: tpx.url + "/menus" } : null;
  const dm = menuFor(park, r);
  const mc = el("section", "rp-card"); mc.appendChild(el("h3", "", "Menu"));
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

  // more links + food passport
  const more = el("section", "rp-card rp-cta"); more.appendChild(el("h3", "", "More"));
  if (tpx.url) more.appendChild(actBtn(tpx.url, "Read the TouringPlans review", "Tips, photos and reader ratings"));
  more.appendChild(actBtn("https://disneyworld.disney.go.com/dining/" + park.slug + "/", `All ${park.name} dining`, "Browse every restaurant on Disney’s site"));
  const foodSave = el("button", "act"); foodSave.type = "button";
  foodSave.appendChild(el("span", "al", "Add to food passport")); foodSave.appendChild(el("span", "as", "Save this restaurant to your want-to-try list"));
  const inPassport = () => companion.foodLog.some(x => x.park === park.id && x.name === r.name);
  const markSaved = () => { foodSave.querySelector(".al").textContent = "In your food passport"; foodSave.disabled = true; };
  foodSave.addEventListener("click", () => {
    if (!inPassport()) { companion.foodLog.unshift({id:newId(),name:r.name,status:"want",park:park.id,festival:"Year-round / other",rating:0,price:"",date:dateKey(new Date())}); saveCompanion(); }
    markSaved();
  });
  if (inPassport()) markSaved();
  more.appendChild(foodSave);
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


/* ---------- More (#more) and About & data (#about) ---------- */
function moreRow(ic, tone, title, sub, target) {
  const li = el("li"), a = el(typeof target === "function" ? "button" : "a", "row");
  if (typeof target === "function") { a.type = "button"; a.addEventListener("click", () => target(a)); } else a.href = target;
  const t = el("span", "row-ico tone-" + tone); t.appendChild(icon(ic)); a.appendChild(t);
  a.appendChild(rowBody(title, [sub]));
  a.appendChild(rowChev());
  li.appendChild(a);
  return li;
}
function moreGroup(title, rows) {
  const sec = el("section", "more-group");
  if (title) sec.appendChild(el("h2", "group-title", title));
  const ul = el("ul", "list");
  rows.forEach(r => ul.appendChild(r));
  sec.appendChild(ul);
  return sec;
}
function renderMore() {
  const out = $("out"); out.innerHTML = "";
  const page = el("div", "more-page");
  page.appendChild(moreGroup("Plan", [
    moreRow("signpost", "a", "Should I go?", "Go, go early, another park, another day, or skip", "#go"),
    moreRow("calendar", "b", "Crowd calendar", "This week and the next two months, per park", "#calendar"),
    moreRow("list", "c", "Trip planner", "Your day, saved on this phone", "#planner")
  ]));
  page.appendChild(moreGroup("In the parks", [
    moreRow("utensils", "d", "Restaurants", "Walk-up waits, menus and photos", "#restaurants"),
    moreRow("sparkle", "e", "Shows & fireworks", "Parades, shows and fireworks by day", "#shows"),
    moreRow("map", "f", "Park map", "Live waits on the map, rides near you", b => openMap(null, null, b))
  ]));
  // appearance
  const ap = getAppearance();
  const sec = el("section", "more-group");
  sec.appendChild(el("h2", "group-title", "Display"));
  const ul = el("ul", "list settings");
  const li1 = el("li"), r1 = el("div", "row setting");
  const t1 = el("span", "row-ico tone-g"); t1.appendChild(icon("contrast")); r1.appendChild(t1);
  r1.appendChild(rowBody("Appearance", ap.sun ? ["Sun mode keeps it light"] : []));
  const seg = el("div", "seg appear-seg"); seg.setAttribute("role", "group"); seg.setAttribute("aria-label", "Appearance");
  [["system", "Auto"], ["light", "Light"], ["dark", "Dark"]].forEach(([k, label]) => {
    const b = el("button", "", label); b.type = "button";
    b.setAttribute("aria-pressed", String((ap.theme || "system") === k));
    b.disabled = !!ap.sun;
    b.onclick = () => { const a = getAppearance(); a.theme = k; setAppearance(a); renderMore(); };
    seg.appendChild(b);
  });
  r1.appendChild(seg); li1.appendChild(r1); ul.appendChild(li1);
  const li2 = el("li"), r2 = el("label", "row setting");
  const t2 = el("span", "row-ico tone-h"); t2.appendChild(icon("sun")); r2.appendChild(t2);
  r2.appendChild(rowBody("Sun mode", ["Maximum contrast for bright sunlight"]));
  const sw = el("span", "switch"), cb = el("input"); cb.type = "checkbox"; cb.checked = !!ap.sun; cb.setAttribute("role", "switch");
  cb.setAttribute("aria-label", "Sun mode");
  cb.onchange = () => { const a = getAppearance(); a.sun = cb.checked; setAppearance(a); renderMore(); };
  sw.append(cb, el("i")); r2.appendChild(sw); li2.appendChild(r2); ul.appendChild(li2);
  sec.appendChild(ul);
  page.appendChild(sec);
  page.appendChild(moreGroup("", [moreRow("info", "i", "About & data sources", "Where the numbers come from, and how good they are", "#about")]));
  page.appendChild(el("p", "note more-foot", "Unofficial fan-made companion; not affiliated with or endorsed by The Walt Disney Company. Your trips, alerts and settings stay on this phone."));
  out.appendChild(page);
}
function renderAbout() {
  const out = $("out"); out.innerHTML = "";
  const page = el("div", "about-page");
  const card = (title, paras) => {
    const c = el("section", "card about-card");
    c.appendChild(el("h2", "", title));
    paras.forEach(p => { const x = el("p"); if (typeof p === "string") x.textContent = p; else x.append(...p); c.appendChild(x); });
    page.appendChild(c);
  };
  const link = (text, href) => { const a = el("a", "", text); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };
  card("Magic Companion", [
    "An unofficial, fan-made companion for Walt Disney World: live waits, crowd forecasts, the best park right now, hourly ride predictions and the weather, in one place.",
    "Not affiliated with or endorsed by The Walt Disney Company. Park names are used only to describe the parks."
  ]);
  card("Forecasts", [
    "Crowd levels, best-park picks and hourly ride predictions are forecasts from park schedules, a sourced event calendar, the weather and medians of recent posted waits. They are estimates, not official Disney data, and every forecast is re-scored each night as the app collects its own data.",
    "Waits are the parks’ posted estimates and may be incomplete. Comfort scores are estimates too."
  ]);
  page.appendChild(calAccuracy());
  card("Data sources", [
    ["Live waits, hours and showtimes: ", link("ThemeParks.wiki", "https://www.themeparks.wiki/"), ". Park hours and showtimes come from the parks’ posted schedules and can change without notice; showtimes for future dates are estimates until the park posts them."],
    ["Crowd history, crowd forecasts, ride lands and backup live waits: ", link("Powered by Queue-Times.com", "https://queue-times.com/"), ". Our crowd model is trained on Queue-Times’ crowd-calendar history (used with permission) and blends in its forecast when that has proven to help."],
    ["Weather: the ", link("National Weather Service", "https://www.weather.gov/"), " (backup: ", link("Open-Meteo.com", "https://open-meteo.com/"), "). Climate normals from NOAA NCEI and Iowa Environmental Mesonet."],
    ["Restaurant ratings: ", link("TouringPlans", "https://touringplans.com/walt-disney-world/dining/ratings"), " reader surveys (share of thumbs-up), saved in October 2026; they change over time. Restaurant and ride photos and descriptions are Disney’s."],
    ["Map data © ", link("OpenStreetMap contributors", "https://www.openstreetmap.org/copyright"), "."]
  ]);
  card("Privacy", [
    "Trip plans, ride alerts, settings and today’s wait history are saved only in this browser and never leave your phone. They don’t sync between devices.",
    "Your location is read only after you open the map or tap Find me (or if you already allowed it), and it stays on the phone."
  ]);
  out.appendChild(page);
}

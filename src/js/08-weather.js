/* ---------- weather and comfort ----------
   The forecast itself (NWS, with Open-Meteo as a fallback) lives in 09-weather-forecast.js and MC.wx (07-wx-model.js).
   `wx` holds the conditions for the current hour in the shape this tile has always used. */
const RAIN_CODES = MC.wx.RAIN_CODES;

function wxText(c) {
  if (c === 0) return "Clear";
  if (c === 1) return "Mostly clear";
  if (c === 2) return "Partly cloudy";
  if (c === 3) return "Overcast";
  if (c === 45 || c === 48) return "Fog";
  if (c >= 51 && c <= 57) return "Drizzle";
  if (c >= 61 && c <= 67) return "Rain";
  if (c >= 71 && c <= 77) return "Snow";
  if (c >= 80 && c <= 82) return "Rain showers";
  if (c >= 95) return "Thunderstorms";
  return "Mixed conditions";
}

// Comfort 0 to 10, tuned for Florida theme-park days. Starts at 10 and subtracts:
//  heat: nothing up to 78°F feels-like, then up to 4.5 points at 105°F
//  cold: nothing down to 62°F feels-like, then up to 8 points at 30°F
//  humidity: a major factor once the air is above 75°F. It grows with humidity (from 45% to 95%)
//            and with temperature, up to 4.5 points. Below 75°F only extreme humidity or dry air counts.
//  wind: up to 2.5 points between 15 and 40 mph
//  rain: up to 3.5 while it is falling; the chance of rain adds up to 1.5 (reached at 70%)
//  sun: Florida sun is strong. With the sun out, anything over 65°F air temperature gets less comfortable in direct sun
//       than in the shade. It starts at 65°F, reaches a full point at 75°F under a clear sky (a perfect 10 in the shade is
//       a 9 in the sun), and grows to 2 points by about 98°F. Clouds, evening and night shrink it to nothing.
//       The score reports both: `score` (in the sun) and `shade` (what it would be out of the sun).
// The score never goes below 1. Example: 90°F at 75% humidity scores about 4.4 in the shade ("Fair").
// How strongly the sun is shining right now, 0 to 1 (null when the weather service gave no sun data).
// (the scoring itself lives in MC.wx so the hourly forecast and this tile always agree; a thunder chance adds a storm term)
function sunLevel(w) { return MC.wx.sunLevel(w); }
function comfort(w) { return MC.wx.comfort(w); }
function headsUp(w) {
  const m = [];
  const eff = Math.max(w.wind, w.gust * 0.6);
  if (w.code >= 95) m.push("Thunderstorms are nearby, and outdoor rides may pause for lightning.");
  else if (w.rain > 0 || RAIN_CODES.includes(w.code)) m.push("It’s raining in the area now. Bring a poncho.");
  else if (w.chance >= 50) m.push("Rain is likely this hour. Pack a poncho.");
  else if (w.chance >= 30) m.push("A shower is possible. Keep a poncho handy.");
  if (w.feels >= 105) m.push("Dangerous heat. Take frequent air-conditioned breaks and drink plenty of water.");
  else if (w.feels >= 95) m.push("It’s very hot. Drink water often and plan indoor breaks.");
  else if (w.feels >= 88) m.push("It’s hot out. Look for shade and refill your water bottle.");
  else if (w.feels <= 50) m.push("It’s cold out. Bring a jacket.");
  else if (w.feels <= 60) m.push("It’s cool out. A light layer will help.");
  if (w.temp > 75 && w.rh >= 75 && w.feels < 95) m.push("It’s humid, so it will feel heavier than the temperature suggests.");
  if (eff >= 25) m.push("It’s windy, so some outdoor rides and shows may pause.");
  const sp = comfort(w).sun;
  if (sp >= 0.4 && !(w.rain > 0 || RAIN_CODES.includes(w.code))) m.push(`The sun is strong, so shade feels about ${sp.toFixed(1).replace(/\.0$/, "")} point${sp >= 1.5 ? "s" : ""} more comfortable. Sunscreen and a hat help${w.uv >= 8 ? " (the UV index is very high)" : ""}.`);
  return m.length ? m.join(" ") : "Conditions look pleasant. Enjoy the parks.";
}
const comfortLabel = n => MC.wx.comfortLabel(n);

// The Today weather card: now (icon, temperature, feels-like, comfort), one helpful line, the next 12 hours and
// any National Weather Service alert. Raw service errors never show: it says the forecast is unavailable instead.
function renderWeather() {
  const box = $("wx");
  box.innerHTML = "";
  if (wxf.hours.length) { const cur = MC.wx.current(wxf.hours, Date.now()); if (cur) wx = cur; }
  wxAlertBanner(box);
  if (!wx) {
    box.classList.add("is-empty");
    box.appendChild(el("div", "wx-empty", wxErr ? "Weather is unavailable right now. It will try again on the next refresh." : "Loading the forecast…"));
    return;
  }
  box.classList.remove("is-empty");
  const c = comfort(wx), hrs = wxf.hours.length ? MC.wx.nextHours(wxf.hours, Date.now(), 12) : [];
  const now = el("div", "wx-now");
  const ic = wxIcon(hrs.length ? hrs[0].icon : (wx.code >= 95 ? "storm" : RAIN_CODES.includes(wx.code) ? "rain" : wx.code <= 1 ? "sun" : "partly"), wxText(wx.code));
  ic.classList.add("big");
  now.appendChild(ic);
  const t = el("div", "wx-temp");
  t.appendChild(el("b", "", `${Math.round(wx.temp)}°`));
  t.appendChild(el("span", "", `Feels ${Math.round(wx.feels)}° · ${wxText(wx.code)}`));
  now.appendChild(t);
  const cb = el("div", "wx-comfort " + (c.score >= 6.5 ? "good" : c.score >= 4 ? "fair" : "rough"));
  cb.appendChild(el("b", "", c.score.toFixed(1)));
  cb.appendChild(el("span", "", comfortLabel(c.score)));
  cb.setAttribute("aria-label", `Comfort ${c.score.toFixed(1)} out of 10, ${comfortLabel(c.score).toLowerCase()}${c.sun >= 0.3 ? `, ${c.shade.toFixed(1)} in the shade` : ""}`);
  cb.title = `Comfort out of 10${c.sun >= 0.3 ? ` (${c.shade.toFixed(1)} in the shade)` : ""}`;
  now.appendChild(cb);
  box.appendChild(now);
  // one line: the forecast headline if there is one, otherwise the most useful heads-up
  const hl = wxf.hours.length ? MC.wx.headline(wxf.hours, Date.now()) : "";
  const tip = headsUp(wx).split(/(?<=\.)\s+/)[0];
  box.appendChild(el("p", "wx-line", hl ? hl + "." : tip));
  if (hl && tip && !/pleasant/i.test(tip)) box.appendChild(el("p", "wx-tip", tip));
  wxStrip(box, hrs);
  const facts = el("div", "wx-facts");
  facts.appendChild(iconText("drop", `Rain ${Math.round(wx.chance)}%`));
  facts.appendChild(iconText("wind", `${Math.round(wx.wind)} mph${wx.gust > wx.wind + 6 ? `, gusts ${Math.round(wx.gust)}` : ""}`));
  if (typeof wx.uv === "number") facts.appendChild(iconText("sun", `UV ${Math.round(wx.uv)}`));
  facts.appendChild(el("span", "wx-src", wxf.fc ? `${wxf.fc.source === "NWS" ? "NWS" : "Open-Meteo"} · ${parkTime(new Date(wxf.at))}` : ""));
  box.appendChild(facts);
}
// Next 12 hours: temperature, rain and thunder chance per hour.
function wxStrip(box, hrs) {
  if (!hrs || !hrs.length) return;
  const sec = el("section", "wx-hours"); sec.setAttribute("aria-label", "Next 12 hours");
  const ol = el("ol", "wx-strip");
  hrs.forEach((h, i) => {
    const li = el("li", "wx-hour" + (h.thunder >= 25 ? " storm" : h.rain >= 30 ? " wet" : ""));
    li.appendChild(el("span", "wx-h-time", i ? h.label : "Now"));
    li.appendChild(wxIcon(h.icon));
    li.appendChild(el("span", "wx-h-temp", h.temp + "°"));
    li.appendChild(el("span", "wx-h-rain" + (h.rain < 20 ? " low" : ""), h.rain + "%"));
    if (h.thunder >= 10) { const s = el("span", "wx-h-storm"); s.appendChild(icon("bolt")); s.appendChild(document.createTextNode(h.thunder + "%")); li.appendChild(s); }
    li.setAttribute("aria-label", `${i ? h.label : "Now"}: ${h.temp} degrees, ${h.rain}% rain${h.thunder >= 10 ? `, ${h.thunder}% storms` : ""}`);
    ol.appendChild(li);
  });
  sec.appendChild(ol);
  box.appendChild(sec);
}
// NWS warnings and advisories (heat, severe storms, tropical) for the resort area.
function wxAlertBanner(box) {
  const live = wxf.alerts.filter(a => !a.ends || a.ends > Date.now());
  if (!live.length) return;
  const sec = el("section", "wx-alert sev-" + (live[0].severity || "x").toLowerCase()); sec.setAttribute("role", "alert");
  live.slice(0, 2).forEach(a => {
    const d = el("details", "wx-alert-item"), sm = el("summary");
    sm.appendChild(icon("alert"));
    sm.appendChild(el("span", "", `${a.event}${a.endsText ? " until " + a.endsText : ""}`));
    d.appendChild(sm);
    if (a.text) d.appendChild(el("p", "", a.text));
    if (a.instruction) d.appendChild(el("p", "wx-alert-do", a.instruction));
    sec.appendChild(d);
  });
  sec.appendChild(el("p", "wx-alert-src", "National Weather Service"));
  box.appendChild(sec);
}

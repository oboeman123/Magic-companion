/* ---------- weather and comfort ---------- */
const WX_URL = "https://api.open-meteo.com/v1/forecast?latitude=28.3852&longitude=-81.5639" +
  "&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m" +
  "&hourly=precipitation_probability,uv_index,cloud_cover,shortwave_radiation&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch" +
  "&timezone=America%2FNew_York&forecast_days=1";
// the same request without the sun variables, used if the service ever refuses them (the comfort score then ignores the sun)
const WX_URL_BASIC = WX_URL.replace("precipitation_probability,uv_index,cloud_cover,shortwave_radiation", "precipitation_probability");
const RAIN_CODES = [51,53,55,56,57,61,63,65,66,67,80,81,82,95,96,99];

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

async function fetchWeather() {
  let res = await request(WX_URL, false);
  if (res.status === 400) res = await request(WX_URL_BASIC, false);
  if (!res.ok) throw new Error(`Weather service error (HTTP ${res.status}).`);
  const j = await res.json();
  const c = j.current;
  let chance = 0, sun = {};
  if (j.hourly && j.hourly.time) {
    const i = j.hourly.time.indexOf(c.time.slice(0, 13) + ":00");
    const at = k => (i >= 0 && j.hourly[k] && typeof j.hourly[k][i] === "number") ? j.hourly[k][i] : null;
    if (at("precipitation_probability") !== null) chance = at("precipitation_probability");
    // sunshine this hour: strength in W/m² (0 at night, about 600 at a clear November noon), UV index, cloud cover %
    sun = { sw: at("shortwave_radiation"), uv: at("uv_index"), cloud: at("cloud_cover") };
  }
  return { temp: c.temperature_2m, feels: c.apparent_temperature, rh: c.relative_humidity_2m,
    rain: c.precipitation || 0, code: c.weather_code, wind: c.wind_speed_10m, gust: c.wind_gusts_10m || 0, chance, ...sun };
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
function sunLevel(w) {
  if (typeof w.sw === "number") return Math.max(0, Math.min(1, w.sw / 600));          // 600 W/m² is a clear midday sun
  if (typeof w.cloud === "number" && typeof w.uv === "number") return w.uv <= 0 ? 0 : Math.max(0, Math.min(1, (1 - w.cloud / 100) * Math.min(1, w.uv / 5)));
  return null;
}
function comfort(w) {
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const T = typeof w.feels === "number" ? w.feels : w.temp, A = w.temp;
  const parts = [];
  const heat = T > 78 ? clamp((T - 78) / 27, 0, 1) * 4.5 : 0;
  const cold = T < 62 ? clamp((62 - T) / 32, 0, 1) * 8 : 0;
  parts.push({ label: cold > heat ? "cold" : "heat", pts: heat + cold });
  let hum = 0, hl = "humidity";
  if (A > 75) hum = clamp((w.rh - 45) / 50, 0, 1) * clamp(0.45 + (A - 75) / 25 * 0.55, 0.45, 1) * 4.5;
  else if (w.rh > 80) hum = clamp((w.rh - 80) / 20, 0, 1) * 0.5;
  else if (w.rh < 25) { hum = clamp((25 - w.rh) / 25, 0, 1); hl = "dry air"; }
  parts.push({ label: hl, pts: hum });
  const eff = Math.max(w.wind, w.gust * 0.6);
  parts.push({ label: "wind", pts: clamp((eff - 15) / 25, 0, 1) * 2.5 });
  const raining = w.rain > 0 || RAIN_CODES.includes(w.code);
  const rainNow = raining ? clamp(1.2 + w.rain * 20, 0, 3.5) : 0;
  const chanceP = clamp(w.chance / 70, 0, 1) * 1.5;
  const wet = Math.max(rainNow, chanceP);
  parts.push({ label: rainNow >= chanceP && raining ? "rain" : "chance of rain", pts: wet });
  const total = parts.reduce((a, p) => a + p.pts, 0);
  const level = sunLevel(w), airT = w.temp;
  const sunPts = level === null || typeof airT !== "number" ? 0 : level * clamp((airT - 65) / 10, 0, 1) * (1 + clamp((airT - 78) / 20, 0, 1));
  if (sunPts > 0) parts.push({ label: "strong sun", pts: sunPts });
  const shade = clamp(Math.round((10 - total) * 10) / 10, 1, 10);
  return { score: clamp(Math.round((10 - total - sunPts) * 10) / 10, 1, 10), shade, sun: sunPts, parts: parts.filter(p => p.pts >= 0.3) };
}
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
const comfortLabel = n => n >= 8.5 ? "Ideal" : n >= 6.5 ? "Comfortable" : n >= 4.5 ? "Fair" : n >= 2.5 ? "Uncomfortable" : "Harsh";

function renderWeather() {
  const box = $("wx");
  box.innerHTML = "";
  if (!wx) {
    box.appendChild(el("div", "stats", wxErr ? "Weather unavailable: " + wxErr : "Loading weather…"));
    return;
  }
  const c = comfort(wx);
  const top = el("div", "wx-top");
  const cb = el("div", "comfort " + (c.score >= 6.5 ? "low" : c.score >= 4 ? "mid" : "high"));
  const big = el("div", "big", c.score.toFixed(1));
  big.appendChild(el("small", "", "/10"));
  cb.appendChild(el("div", "cl", "Comfort"));
  cb.appendChild(big);
  cb.appendChild(el("div", "lab", comfortLabel(c.score)));
  if (c.sun >= 0.3) cb.appendChild(el("div", "shade-line", `${c.shade.toFixed(1)} in the shade`));
  top.appendChild(cb);
  const head = el("div", "wx-head");
  head.appendChild(el("h2", "", "Weather at Disney World"));
  head.appendChild(el("div", "cond", `${wxText(wx.code)} · feels like ${Math.round(wx.feels)}°F`));
  head.appendChild(el("div", "heads", headsUp(wx)));
  const dr = c.parts.filter(p => p.pts >= 0.8).sort((a, b) => b.pts - a.pts).map(p => p.label);
  if (dr.length) head.appendChild(el("div", "lower", "Biggest drags: " + dr.join(", ")));
  top.appendChild(head);
  box.appendChild(top);
  const mt = el("div", "meter"), mi = el("i");
  mi.style.left = ((c.score - 1) / 9 * 100) + "%"; mt.appendChild(mi); box.appendChild(mt);

  const grid = el("div", "wx-stats");
  const stat = (k, v, d) => {
    const s = el("div", "stat");
    s.appendChild(el("div", "k", k)); s.appendChild(el("div", "v", v));
    if (d) s.appendChild(el("div", "d", d));
    grid.appendChild(s);
  };
  stat("Temperature", `${Math.round(wx.temp)}°F`, `Feels like ${Math.round(wx.feels)}°F`);
  stat("Precipitation", `${Math.round(wx.chance)}%`, wx.rain > 0 ? `${wx.rain.toFixed(2)} in falling now` : "Chance this hour, none falling");
  stat("Wind", `${Math.round(wx.wind)} mph`, wx.gust > wx.wind + 4 ? `Gusts to ${Math.round(wx.gust)} mph` : "Steady");
  stat("Humidity", `${Math.round(wx.rh)}%`, wx.temp > 75 && wx.rh >= 75 ? "Very muggy, hurts comfort" : wx.temp > 75 && wx.rh >= 60 ? "Muggy" : wx.rh < 25 ? "Dry" : "Comfortable range");
  const lvl = sunLevel(wx);
  if (lvl !== null) {
    const uvWord = v => v >= 11 ? "Extreme" : v >= 8 ? "Very high" : v >= 6 ? "High" : v >= 3 ? "Moderate" : "Low";
    const state = lvl >= 0.7 ? "Bright sun" : lvl >= 0.35 ? "Some sun" : lvl > 0.05 ? "Mostly cloudy" : "No direct sun";
    stat("Sun", typeof wx.uv === "number" ? `UV ${Math.round(wx.uv)}` : state, `${state}${typeof wx.uv === "number" ? " · " + uvWord(wx.uv) : ""}${c.sun >= 0.3 ? " · shade is cooler" : ""}`);
  }
  box.appendChild(grid);
}


/* Orlando daily weather for the crowd model (Open-Meteo, keyless). Writes data/weather.json:
 *   days[date] = { r: rain probability 0-1 (forecast), t: thunder chance 0-1 (from weather code), f: feels-like high F, p: rain mm }
 * Past dates come from the Historical Forecast API (what the models predicted, so the backtest sees what was knowable);
 * recent/future dates from the live forecast API (next 16 days). Never deletes saved days; a failed call leaves the file as it was. */
import fs from "node:fs";
import path from "node:path";
import { DATA, readJson, writeJson } from "./lib/util.mjs";
const FILE = path.join(DATA, "weather.json"), LAT = 28.38, LON = -81.55;
const VARS = "precipitation_probability_max,precipitation_sum,apparent_temperature_max,weather_code";
const UA = { "user-agent": "MagicCompanion-research/1.0 (+https://github.com/oboeman123/Magic-companion)" };
const iso = d => d.toISOString().slice(0, 10), addD = (s, n) => iso(new Date(Date.parse(s) + n * 864e5));
const thunder = c => c >= 95 ? 0.85 : c >= 80 ? 0.3 : c >= 61 ? 0.15 : 0;
async function pull(base, a, b) {
  const u = `${base}?latitude=${LAT}&longitude=${LON}&start_date=${a}&end_date=${b}&daily=${VARS}&timezone=America/New_York&temperature_unit=fahrenheit`;
  const r = await fetch(u, { headers: UA }); if (!r.ok) throw new Error(base + " HTTP " + r.status);
  const j = (await r.json()).daily; const out = {};
  j.time.forEach((d, i) => { if (j.apparent_temperature_max[i] == null) return; out[d] = { r: j.precipitation_probability_max[i] != null ? Math.round(j.precipitation_probability_max[i]) / 100 : null, t: thunder(j.weather_code[i]), f: Math.round(j.apparent_temperature_max[i]), p: j.precipitation_sum[i] }; });
  return out;
}
const days = (readJson(FILE, { days: {} }) || { days: {} }).days || {};
const today = iso(new Date()), from = process.argv[2] || addD(today, -45);
try {
  for (let a = from; a < today; a = addD(a, 120)) { const b = addD(a, 119) < addD(today, -1) ? addD(a, 119) : addD(today, -1); Object.assign(days, await pull("https://historical-forecast-api.open-meteo.com/v1/forecast", a, b)); }
  Object.assign(days, await pull("https://api.open-meteo.com/v1/forecast", today, addD(today, 15)));
} catch (e) { console.error("weather fetch failed:", e.message); if (!Object.keys(days).length) process.exit(1); }
const keys = Object.keys(days).sort(), sorted = {}; for (const k of keys) sorted[k] = days[k];
writeJson(FILE, { v: 1, source: "open-meteo.com (historical-forecast + forecast), Orlando", updated: today, days: sorted });
console.log(keys.length, "days", keys[0], "..", keys[keys.length - 1]);

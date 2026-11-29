#!/usr/bin/env node
/* Collector: one snapshot of every park's live waits (run every 15 minutes by .github/workflows/collect.yml).
 *
 *   node tools/pipeline/collect.mjs [--force-wx]
 *
 * Sources: ThemeParks.wiki /live and Queue-Times queue_times.json for MK, EPCOT, HS and AK; the NWS latest observation
 * at Orlando International (KMCO) once an hour. Storage (all under CACHE/collector, which CI keeps in the Actions cache
 * and never commits):
 *   raw/YYYY-MM-DD/HHMM_<src>_<park>.json.gz   the untouched responses, kept 2 days (debugging / re-deriving)
 *   samples/YYYY-MM-DD.jsonl                   one line per park per run (compact; kept 35 days):
 *       {t, p, tpw:{m: mean standby of operating attractions, o: open count, n: attractions, d: [down ids], w: {id8: wait}, u: newest update},
 *        qt:{m, o, d: [names], w: {qtId: wait}}}
 *   wx/YYYY-MM.jsonl                            hourly NWS observations (public domain)
 * The nightly job turns samples into derived daily aggregates (park curves, downtime totals, feed health) that are
 * committed; per-ride 15-minute waits stay private, because republishing them would be publishing the feed "as data".
 * Exit code: 0 when at least one park was read from at least one source, 1 when everything failed. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { CACHE, PARK_KEYS, local, addDays, getJson, log, warn, exists } from "./lib/util.mjs";
import { liveData } from "./lib/tpw.mjs";
import { live as qtLive } from "./lib/qt.mjs";
import { tpwSample, qtSample } from "./lib/samples.mjs";

const DIR = path.join(CACHE, "collector");
const RAW_DAYS = 2, SAMPLE_DAYS = 35;

function saveRaw(day, hm, src, park, obj) {
  const f = path.join(DIR, "raw", day, `${hm.replace(":", "")}_${src}_${park}.json.gz`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(obj), { level: 9 }));
}
function prune(sub, keepDays, isDir) {
  const d = path.join(DIR, sub); if (!exists(d)) return;
  const cutoff = addDays(local().date, -keepDays);
  for (const name of fs.readdirSync(d)) if (name.slice(0, 10) < cutoff) fs.rmSync(path.join(d, name), { recursive: true, force: true });
}

async function main() {
  const t0 = Date.now(), L = local(), day = L.date, hm = L.hm, at = new Date().toISOString();
  const results = await Promise.all(PARK_KEYS.map(async park => {
    const [t, q] = await Promise.all([liveData(park), qtLive(park)]);
    if (t) saveRaw(day, hm, "tpw", park, t);
    if (q) saveRaw(day, hm, "qt", park, q);
    return { park, tpw: t ? tpwSample(t) : null, qt: q ? qtSample(q) : null };
  }));
  const lines = results.map(r => JSON.stringify({ t: at, p: r.park, tpw: r.tpw, qt: r.qt }));
  const sf = path.join(DIR, "samples", `${day}.jsonl`);
  fs.mkdirSync(path.dirname(sf), { recursive: true });
  fs.appendFileSync(sf, lines.join("\n") + "\n");
  // NWS observation at the top of each hour (or when this hour has none yet)
  const wf = path.join(DIR, "wx", `${day.slice(0, 7)}.jsonl`), hourKey = `${day} ${String(L.hour).padStart(2, "0")}`;
  const haveHour = exists(wf) && fs.readFileSync(wf, "utf8").includes(`"h":"${hourKey}"`);
  if (!haveHour || process.argv.includes("--force-wx")) {
    const r = await getJson("https://api.weather.gov/stations/KMCO/observations/latest", { accept: "application/geo+json", retries: 2 });
    if (r.ok && r.json && r.json.properties) {
      const p = r.json.properties, v = x => x && x.value != null ? Math.round(x.value * 10) / 10 : null;
      fs.mkdirSync(path.dirname(wf), { recursive: true });
      fs.appendFileSync(wf, JSON.stringify({ h: hourKey, t: p.timestamp, tempC: v(p.temperature), dewC: v(p.dewpoint), rh: v(p.relativeHumidity), heatC: v(p.heatIndex), windKmh: v(p.windSpeed), precip1hMm: v(p.precipitationLastHour), text: p.textDescription || null }) + "\n");
    } else warn("NWS observation: " + (r.error || "no data"));
  }
  prune("raw", RAW_DAYS, true); prune("samples", SAMPLE_DAYS); 
  const okT = results.filter(r => r.tpw).length, okQ = results.filter(r => r.qt).length;
  log(`collect ${day} ${hm}: ThemeParks.wiki ${okT}/4, Queue-Times ${okQ}/4 | ` + results.map(r => `${r.park} ${r.tpw ? r.tpw.m + "m/" + r.tpw.o + " open/" + r.tpw.d.length + " down" : "-"} qt ${r.qt ? r.qt.m + "m" : "-"}`).join(", ") + ` (${Date.now() - t0} ms)`);
  if (!okT && !okQ) process.exit(1);
}
main().catch(e => { console.error(e); process.exit(1); });

// OPTIONAL backup collector (OFF by default). The main collector is the GitHub Actions workflow collect.yml; this
// Netlify scheduled function only does anything when the site's environment variable BACKUP_COLLECTOR is "on".
// Why off: the free Netlify plan has a hard cap of 300 credits a month (going over pauses every site on the account)
// and scheduled functions must finish within 30 seconds.
// What it does when on: every 15 minutes during park hours it reads ThemeParks.wiki and Queue-Times live waits for the
// four parks (all requests in parallel, 8 s timeout each, ~2 s total) and appends one compact sample line per park to
// the Netlify Blobs store "collector" under samples/YYYY-MM-DD.jsonl (35 days kept). Nothing is published.
import { getStore } from "@netlify/blobs";
import { tpwSample, qtSample } from "../../tools/pipeline/lib/samples.mjs";

const PARKS = { mk: ["75ea578a-adc8-4116-a54d-dccb60765ef9", 6], ep: ["47f90d2c-e191-4239-a466-5892ef59a88b", 5], hs: ["288747d1-8b4f-4a64-867e-ea7c9b27bad8", 7], ak: ["1c84a229-8862-4648-9c71-378ddd2c7693", 8] };
const UA = { "user-agent": "MagicCompanion-backup-collector/1.0 (fan-made WDW companion)", accept: "application/json" };
async function getJson(url) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 8000);
  try { const r = await fetch(url, { headers: UA, signal: ac.signal }); return r.ok ? await r.json() : null; } catch (e) { return null; } finally { clearTimeout(t); }
}
const day = (ms = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

export default async () => {
  if (String(process.env.BACKUP_COLLECTOR || "").toLowerCase() !== "on") return new Response("backup collector is off (set BACKUP_COLLECTOR=on to enable)");
  const started = Date.now(), at = new Date().toISOString();
  const rows = await Promise.all(Object.entries(PARKS).map(async ([p, [tpw, qt]]) => {
    const [a, b] = await Promise.all([getJson(`https://api.themeparks.wiki/v1/entity/${tpw}/live`), getJson(`https://queue-times.com/parks/${qt}/queue_times.json`)]);
    return JSON.stringify({ t: at, p, tpw: a ? tpwSample(a) : null, qt: b ? qtSample(b) : null, src: "netlify-backup" });
  }));
  const store = getStore("collector"), key = `samples/${day()}.jsonl`;
  const old = (await store.get(key)) || "";
  await store.set(key, old + rows.join("\n") + "\n");
  // drop files older than 35 days (one cheap check per run)
  const cutoff = day(Date.now() - 35 * 864e5);
  const { blobs } = await store.list({ prefix: "samples/" });
  await Promise.all(blobs.filter(b => b.key.slice(8, 18) < cutoff).map(b => store.delete(b.key)));
  return new Response(`stored ${rows.length} samples in ${Date.now() - started} ms`);
};

// Every 15 minutes, 11:00-06:59 UTC (about 7 AM-1 AM Eastern all year).
export const config = { schedule: "7,22,37,52 0-6,11-23 * * *" };

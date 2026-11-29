/* Shared helpers for the data pipeline (Node 20+, zero dependencies).
 * Paths, park-local dates, polite HTTP with retries and a file cache, JSON read/write that never truncates a good file,
 * and a run log that ends up in the maintainer notes. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const ROOT = process.env.MC_ROOT ? path.resolve(process.env.MC_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DATA = path.join(ROOT, "data");
// Raw downloads (ThemeParks.wiki, Queue-Times) live here: gitignored locally, kept in the GitHub Actions cache in CI.
// They are never committed: the public repo holds only derived outputs.
export const CACHE = process.env.MC_CACHE ? path.resolve(process.env.MC_CACHE) : path.join(ROOT, ".cache");
export const TZ = "America/New_York";
export const PARK_KEYS = ["mk", "ep", "hs", "ak"];
export const TPW_IDS = {
  mk: "75ea578a-adc8-4116-a54d-dccb60765ef9", ep: "47f90d2c-e191-4239-a466-5892ef59a88b",
  hs: "288747d1-8b4f-4a64-867e-ea7c9b27bad8", ak: "1c84a229-8862-4648-9c71-378ddd2c7693"
};
export const TPW_CODE = { mk: "MK", ep: "EP", hs: "HS", ak: "AK" };
export const QT_IDS = { mk: 6, ep: 5, hs: 7, ak: 8 };
export const PARK_NAME = { mk: "Magic Kingdom", ep: "EPCOT", hs: "Hollywood Studios", ak: "Animal Kingdom" };

// Identify ourselves to every source. In GitHub Actions the repository URL is added so site owners can reach the maintainer.
export const USER_AGENT = "MagicCompanion-pipeline/1.0 (fan-made WDW companion; polite scheduled reader" +
  (process.env.PIPELINE_CONTACT ? "; +" + process.env.PIPELINE_CONTACT : "") + ")";

/* ---------- dates in park time ---------- */
const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function local(ms = Date.now()) {
  const p = {}; for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24, min: +p.minute, hm: `${p.hour % 24 < 10 ? "0" : ""}${+p.hour % 24}:${p.minute}` };
}
export const today = () => local().date;
export const addDays = (ds, n) => new Date(Date.parse(ds + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const dayDiff = (a, b) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 864e5);
export const ym = ds => ds.slice(0, 7);
export function monthsFrom(ds, n) { const out = []; let [y, m] = ds.split("-").map(Number); for (let i = 0; i < n; i++) { out.push(`${y}-${String(m).padStart(2, "0")}`); if (++m > 12) { m = 1; y++; } } return out; }
export function monthsBetween(a, b) { const out = []; let [y, m] = a.split("-").map(Number); const [yb, mb] = b.split("-").map(Number); while (y < yb || (y === yb && m <= mb)) { out.push(`${y}-${String(m).padStart(2, "0")}`); if (++m > 12) { m = 1; y++; } } return out; }

/* ---------- run log (collected into the nightly notes) ---------- */
export const runLog = { warnings: [], errors: [], info: [] };
export const log = (...a) => { const s = a.join(" "); console.log(s); runLog.info.push(s); };
export const warn = (...a) => { const s = a.join(" "); console.warn("WARN " + s); runLog.warnings.push(s); };
export const fail = (...a) => { const s = a.join(" "); console.error("ERROR " + s); runLog.errors.push(s); };
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- files ---------- */
export function readJson(file, dflt = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return dflt; }
}
export function readJsonGz(file, dflt = null) {
  try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString("utf8")); } catch (e) { return dflt; }
}
// Atomic write: a crash or a bad night can never leave a half-written file behind.
export function writeJson(file, obj, { pretty = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, (pretty ? JSON.stringify(obj, null, 1) : JSON.stringify(obj)) + "\n");
  fs.renameSync(tmp, file);
}
export function writeJsonGz(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj), { level: 9 }));
  fs.renameSync(tmp, file);
}
export function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp"; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file);
}
export const exists = f => { try { fs.accessSync(f); return true; } catch (e) { return false; } };
export const ageHours = f => { try { return (Date.now() - fs.statSync(f).mtimeMs) / 36e5; } catch (e) { return Infinity; } };

/* ---------- HTTP ---------- */
// fetch with a timeout, retries (network errors, 5xx, 429 with Retry-After) and a polite user agent.
// Returns {ok, status, text, headers} and never throws.
export async function httpGet(url, { headers = {}, retries = 3, timeoutMs = 30000, accept = "application/json" } = {}) {
  let last = { ok: false, status: 0, text: "", headers: new Headers(), error: null };
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { "user-agent": USER_AGENT, accept, ...headers }, signal: ac.signal });
      const text = await res.text();
      last = { ok: res.ok, status: res.status, text, headers: res.headers, error: null };
      if (res.ok) return last;
      if (res.status === 429 || res.status >= 500) {
        const ra = +(res.headers.get("retry-after") || 0);
        if (ra > 120) return last;                       // a long back-off: give up for this run rather than stall the job
        await sleep(Math.max(2, ra || 2 ** attempt * 2) * 1000); continue;
      }
      return last;                                        // 4xx: retrying will not help
    } catch (e) {
      last = { ok: false, status: 0, text: "", headers: new Headers(), error: String(e && e.message || e) };
      await sleep(2 ** attempt * 1500);
    } finally { clearTimeout(timer); }
  }
  return last;
}
export async function getJson(url, opts = {}) {
  const r = await httpGet(url, opts);
  if (!r.ok) return { ok: false, status: r.status, error: r.error || `HTTP ${r.status}`, json: null, headers: r.headers };
  try { return { ok: true, status: r.status, json: JSON.parse(r.text), text: r.text, headers: r.headers }; }
  catch (e) { return { ok: false, status: r.status, error: "bad JSON", json: null, headers: r.headers }; }
}

/* ---------- small maths ---------- */
export const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
export const median = a => { const s = a.filter(x => x != null).sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
export const round = (x, d = 1) => x == null || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d;

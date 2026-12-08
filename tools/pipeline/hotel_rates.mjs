/* Weekly snapshot of Disney resort prices as a crowd signal, read from MagicFinders' public per-resort pages
 * (robots.txt allows public pages; unofficial, "lowest room rate Disney's booking site showed for 1 night, 2 adults, before tax").
 * Appends to data/hotels/rates.csv (columns as rates_template.csv). One snapshot per day max; never deletes rows.
 * Polite: 11 requests, 3 s apart, once a week, honest User-Agent. Safe to fail: the nightly run simply has no new rows. */
import fs from "node:fs";
import path from "node:path";
import { DATA } from "./lib/util.mjs";
const BASE = "https://www.magicfinders.com", FILE = path.join(DATA, "hotels", "rates.csv");
const HEAD = "seen_on,stay_date,resort,room_type,adults,nightly_rate_usd,available,source";
const UA = `MagicCompanion-research/1.0 (+${process.env.PIPELINE_CONTACT || "https://github.com/oboeman123/Magic-companion"}; weekly, read-only)`;
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = h => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " | ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/(\s*\|\s*)+/g, " | ");
async function get(p) { const r = await fetch(BASE + p, { headers: { "user-agent": UA } }); if (!r.ok) throw new Error(p + " HTTP " + r.status); return r.text(); }
const today = new Date().toISOString().slice(0, 10), now = Date.parse(today);
const iso = (m, d) => { let y = new Date(now).getUTCFullYear(); let t = Date.UTC(y, MON[m], +d); if (t < now - 3 * 864e5) t = Date.UTC(y + 1, MON[m], +d); return new Date(t).toISOString().slice(0, 10); };
export function parseResort(html) {
  const t = text(html), name = (t.match(/Disney World resorts \| ([^|]+?) \| Walt Disney World/) || [])[1];
  const i = t.indexOf("Night by night"), rows = [];
  if (!name || i < 0) return { name, rows };
  const re = /\| (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) (\d{1,2}) \|(?: weekend night \|)? (\$[\d,]+|no room) \|/g; let m;
  const tail = t.slice(i); while ((m = re.exec(tail))) rows.push({ date: iso(m[1], m[2]), rate: m[3] === "no room" ? null : +m[3].replace(/[$,]/g, "") });
  return { name, rows };
}
async function main() {
  const idx = await get("/disney-hotel-prices"), links = [...new Set([...idx.matchAll(/href="(\/disney-world\/resorts\/[a-z0-9-]+)"/g)].map(m => m[1]))];
  if (links.length < 5) throw new Error("resort links not found (" + links.length + ")");
  const have = fs.existsSync(FILE) ? fs.readFileSync(FILE, "utf8") : HEAD + "\n";
  if (have.split("\n").some(l => l.startsWith(today + ","))) { console.log("already have today's snapshot"); return; }
  const out = [];
  for (const l of links) {
    try { const { name, rows } = parseResort(await get(l)); if (rows.length < 20) { console.warn("too few rows for", l, rows.length); continue; }
      for (const r of rows) out.push([today, r.date, name.replace(/^Disney's /, "").replace(/,/g, ""), "lowest available room", 2, r.rate ?? "", r.rate == null ? "no" : "yes", "magicfinders.com (unofficial)"].join(","));
      console.log(name, rows.length, "nights"); } catch (e) { console.warn(l, e.message); }
    await sleep(3000);
  }
  if (out.length < 200) throw new Error("only " + out.length + " rows; not writing");
  fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, have.replace(/\n*$/, "\n") + out.join("\n") + "\n");
  console.log("added", out.length, "rows");
}
if (process.argv[1] && process.argv[1].endsWith("hotel_rates.mjs")) main().catch(e => { console.error("hotel snapshot failed:", e.message); process.exit(1); });

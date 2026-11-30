#!/usr/bin/env node
/* Archive Disney's public pass block-out feed (blockoutdates.disney.com: Main Entrance Pass, Employee Self-Admission,
 * Pass en Scene, One-Day Park Hopper Guest Ticket) for the four Walt Disney World parks into data/blockouts.json.
 * Disney blocks these passes on its busiest days, so the dates are an insider capacity signal; the file keeps the date each
 * block was FIRST SEEN so history accumulates for later tests (block-out days, and the days right after a block ends).
 * Guest Annual Passholder tiers are NOT in this feed (disneyworld.disney.go.com is not reachable from CI); see data/blockouts.json "note". */
import path from "node:path";
import { DATA, readJson, writeJson, log, warn, today, getJson } from "./lib/util.mjs";
const FEED = "https://blockoutdates.disney.com/data/en/parks-feed.json";
const PARK = { "Magic Kingdom": "mk", "Epcot": "ep", "Disney's Hollywood Studios": "hs", "Disney's Animal Kingdom": "ak" };
const iso = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
export async function main() {
  const res = await getJson(FEED); if (!res.ok || !Array.isArray(res.json)) { warn("blockouts: feed not reachable: " + (res.error || res.status)); return { skipped: true }; }
  const feed = res.json;
  const file = path.join(DATA, "blockouts.json"), db = readJson(file, null) || { note: "Cast/employee and Main Entrance Pass block-outs (NOT guest Annual Passholder tiers). firstSeen = date Disney's feed first showed the block.", parks: {mk:[],ep:[],hs:[],ak:[]} };
  let added = 0;
  for (const p of feed) {
    const name = String(p.park_data && p.park_data.park_address && p.park_data.park_address.address || "").split(":")[0].trim(), key = PARK[name]; if (!key) continue;
    db.parks[key] = db.parks[key] || [];
    const seen = new Set(db.parks[key].map(b => b.start + b.end));
    for (const b of p.park_data.blockouts || []) {
      const k = iso(b.start_date) + iso(b.end_date);
      if (seen.has(k)) continue;
      db.parks[key].push({ start: iso(b.start_date), end: iso(b.end_date), passes: (b.passes || []).map(x => String(x.name).replace(/<[^>]+>/g, "")), firstSeen: today() }); added++;
    }
    db.parks[key].sort((a, c) => a.start.localeCompare(c.start));
  }
  db.updated = today(); db.source = FEED;
  writeJson(file, db, { pretty: true }); log(`blockouts: ${added} new block(s); ${Object.values(db.parks).reduce((n, a) => n + a.length, 0)} on file`);
  return { added };
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });

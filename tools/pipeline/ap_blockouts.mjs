#!/usr/bin/env node
/* Archive the Walt Disney World guest Annual Pass block-out calendar (Incredi, Sorcerer, Pirate, Pixie Dust) into
 * data/ap_blockouts.json. Disney's own calendar is not reachable from CI, so this reads ThemePark IQ's public mirror of it
 * (day-by-day open/blocked grid per pass). Dates are only added/updated, never deleted, so history accumulates for the model:
 * the crowd model uses "how many lower tiers are blocked" (all but Incredi blocked = a passholder-light day) and the days
 * right after a block ends (the unblocked surge). Derived dates only. */
import path from "node:path";
import { DATA, readJson, writeJson, httpGet, log, warn, today } from "./lib/util.mjs";
const URL_ = "https://www.themeparkiq.com/disneyworld/tickets/blockout-calendar";
const TIER = [["incredi", /Incredi/i], ["sorcerer", /Sorcerer/i], ["pirate", /Pirate/i], ["pixie", /Pixie/i]];
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function parse(html) {
  const out = { incredi: {}, sorcerer: {}, pirate: {}, pixie: {} };
  const re = /aria-label="([^"]+?) — ([A-Za-z]+) (\d{4})"|data-status="(\w+)"\s+title="[A-Za-z]{3}, ([A-Za-z]{3}) (\d+):/g;
  let m, tier = null, year = null;
  while ((m = re.exec(html))) {
    if (m[1]) { const t = TIER.find(([, rx]) => rx.test(m[1])); tier = t ? t[0] : null; year = +m[3]; continue; }
    if (!tier) continue;
    const mo = MON[m[5].toLowerCase()]; if (!mo) continue;
    const d = `${year}-${String(mo).padStart(2, "0")}-${String(+m[6]).padStart(2, "0")}`;
    out[tier][d] = m[4] === "blocked" ? 1 : 0;
  }
  return out;
}
export async function main() {
  const r = await httpGet(URL_); if (!r.ok) { warn("ap_blockouts: page not reachable: " + (r.error || r.status)); return { skipped: true }; }
  const got = parse(r.text), n = Object.values(got).reduce((a, t) => a + Object.keys(t).length, 0);
  if (n < 400) { warn(`ap_blockouts: parsed only ${n} days; page layout may have changed, keeping the saved file`); return { skipped: true }; }
  const file = path.join(DATA, "ap_blockouts.json"), db = readJson(file, null) || { tiers: { incredi: {}, sorcerer: {}, pirate: {}, pixie: {} } };
  for (const t of Object.keys(got)) Object.assign(db.tiers[t], got[t]);
  const all = Object.values(db.tiers).flatMap(t => Object.keys(t)).sort();
  db.from = all[0]; db.to = all.at(-1); db.updated = today();
  db.note = "1 = blocked, 0 = open, per Annual Pass tier. Source: ThemePark IQ mirror of Disney's pass calendars. Dates are kept once seen (history accumulates).";
  writeJson(file, db); log(`ap_blockouts: ${n} days parsed; file spans ${db.from}..${db.to}`);
  return { n };
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });

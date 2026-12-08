/* Disney resort room prices as a crowd signal. Input: data/hotels/rates.csv (columns in rates_template.csv): what a fixed
 * room (e.g. Pop Century standard view, 2 adults) quoted for each stay night on the day it was looked up.
 * A night's signal = its price relative to the median of nearby nights from the SAME lookup and the SAME resort/room (several resorts are averaged) (like the Lightning Lane price signal);
 * 'available = no' (sold out) counts as +0.35. Only look-ups made 1-60 days before the stay are used, so the signal can be
 * known in advance. Returns {date: rel} with rel in log units (positive = pricier/fuller than nearby nights). */
import fs from "node:fs";
import path from "node:path";
import { DATA } from "./util.mjs";
export function loadHotels(file = path.join(DATA, "hotels", "rates.csv")) {
  if (!fs.existsSync(file)) return null;
  const rows = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean), head = rows.shift().split(",").map(s => s.trim());
  const ix = k => head.indexOf(k), bySeen = {};
  for (const line of rows) {
    const c = line.split(","), grp = [c[ix("resort")], c[ix("room_type")], c[ix("adults")]].join("|"), seen = c[ix("seen_on")], d = c[ix("stay_date")], rate = parseFloat(c[ix("nightly_rate_usd")]), avail = (c[ix("available")] || "").toLowerCase();
    if (!seen || !d) continue;
    const lead = (Date.parse(d) - Date.parse(seen)) / 864e5; if (lead < 1 || lead > 60) continue;
    (bySeen[seen + "#" + grp] = bySeen[seen + "#" + grp] || {})[d] = avail === "no" ? null : (isFinite(rate) ? rate : undefined);
  }
  const out = {};
  for (const [seen, days] of Object.entries(bySeen)) {
    const vals = Object.values(days).filter(v => v > 0).sort((a, b) => a - b); if (vals.length < 7) continue;
    const med = vals[Math.floor(vals.length / 2)];
    for (const [d, v] of Object.entries(days)) { const rel = v === null ? 0.35 : v > 0 ? Math.log(v / med) : null; if (rel != null) (out[d] = out[d] || []).push(rel); }
  }
  const res = {}; for (const [d, a] of Object.entries(out)) res[d] = a.reduce((x, y) => x + y, 0) / a.length;
  return Object.keys(res).length ? res : null;
}

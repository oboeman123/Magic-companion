/* Compact 15-minute samples from one live snapshot (pure functions; used by collect.mjs and the optional Netlify
 * backup collector). tpw: ThemeParks.wiki /live; qt: Queue-Times queue_times.json. */
export function tpwSample(j) {
  const ents = ((j && j.liveData) || []).filter(e => e.entityType === "ATTRACTION");
  const w = {}, down = []; let open = 0, newest = 0;
  for (const e of ents) {
    const id8 = String(e.id).slice(0, 8), wt = e.queue && e.queue.STANDBY ? e.queue.STANDBY.waitTime : null;
    if (e.lastUpdated) newest = Math.max(newest, Date.parse(e.lastUpdated) || 0);
    if (e.status === "OPERATING") { open++; if (typeof wt === "number") w[id8] = wt; }
    else if (e.status === "DOWN") down.push(id8);
  }
  const vals = Object.values(w);
  return { m: vals.length >= 3 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 : null, o: open, n: ents.length, d: down, w, u: newest ? new Date(newest).toISOString() : null };
}
export function qtSample(j) {
  const rides = [...((j && j.lands) || []).flatMap(l => l.rides || []), ...((j && j.rides) || [])];
  const w = {}, down = []; let open = 0;
  for (const r of rides) {
    if (r.is_open) { open++; if (typeof r.wait_time === "number" && r.wait_time > 0) w[r.id] = r.wait_time; }
  }
  const vals = Object.values(w);
  return { m: vals.length >= 3 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 : null, o: open, n: rides.length, w };
}

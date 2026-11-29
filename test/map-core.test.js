// Node test for MC.mapcore: decodes every park file, reproduces the build script's route checks, times the routing.
// Run: node test/map-core.test.js   (exit code 1 on failure)
const fs = require("fs"), path = require("path"), C = require("../src/js/82-map-core.js");
const dir = path.join(__dirname, "..", "data", "maps"); let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log("FAIL", msg); } };
const byName = (park, s) => Object.values(park.ents).find(e => e.name.toLowerCase().includes(s.toLowerCase()));
const CASES = { mk: [["@28.4187273,-81.5811976", "Space Mountain", 314], ["@28.4187273,-81.5811976", "Tiana", 482], ["Space Mountain", "Tiana", 773], ["TRON", "Haunted Mansion", 637]],
  ep: [["Spaceship Earth", "Frozen Ever After", 788], ["Frozen Ever After", "Remy", 1045], ["Test Track", "Soarin", 561]],
  hs: [["Rise of the Resistance", "Slinky", 379], ["Tower of Terror", "Runaway Railway", 437]],
  ak: [["Flight of Passage", "Everest", 779], ["Kilimanjaro", "Flight of Passage", 555]] };
const out = {};
for (const k of ["mk", "ep", "hs", "ak"]) {
  const raw = fs.readFileSync(path.join(dir, `park_${k}.json`));
  let t = process.hrtime.bigint(); const park = C.decode(JSON.parse(raw), k); const decMs = Number(process.hrtime.bigint() - t) / 1e6;
  const res = [];
  for (const [a, b, ref] of CASES[k]) {
    const A = a.startsWith("@") ? a.slice(1).split(",").map(Number) : byName(park, a).id, B = byName(park, b).id;
    t = process.hrtime.bigint(); const r = C.route(park, A, B); const ms = Number(process.hrtime.bigint() - t) / 1e6;
    const err = (r.metres - ref) / ref;
    res.push(`${a.slice(0, 14)}→${b}: ${r.metres} m (ref ${ref}, ${(err * 100).toFixed(1)}%) ${r.minutes} min, ${ms.toFixed(1)} ms`);
    ok(Math.abs(err) < 0.08, `${k} ${a}->${b} ${r.metres} vs ${ref}`);
    ok(r.line.length > 2 && C.metres(r.line[0], Array.isArray(A) ? A : park.pts[park.ents[A].g]) < 1, `${k} route line starts at origin`);
  }
  // line length vs reported metres (line should follow the path)
  const e = C.PARKS[k].entry, F = C.field(park, e);
  const entrySnap = F.from.off;
  ok(entrySnap < 60, `${k} entrance snaps within 60 m (got ${entrySnap.toFixed(0)})`);
  t = process.hrtime.bigint(); const F2 = C.field(park, e); const fieldMs = Number(process.hrtime.bigint() - t) / 1e6;
  t = process.hrtime.bigint(); const wc = C.nearestPois(F2, "wc"); const wcMs = Number(process.hrtime.bigint() - t) / 1e6;
  t = process.hrtime.bigint(); C.nearestPois(F2, "wc"); const wcMs2 = Number(process.hrtime.bigint() - t) / 1e6;
  const sample = Object.values(park.ents).filter(x => x.type === "A").slice(0, 8).map(x => [x, C.pathTo(F2, x.id)]).filter(([, p]) => !p.trainMin).map(([x, p]) => { let L = 0; for (let i = 1; i < p.line.length; i++) L += C.metres(p.line[i - 1], p.line[i]); return Math.abs(L - (p.metres - x.d)) / p.metres; });
  ok(Math.max(...sample) < 0.03, `${k} drawn line length matches metres (max dev ${(Math.max(...sample) * 100).toFixed(1)}%)`);
  const sf = C.route(park, e, byName(park, CASES[k][0][1]).id, { stepFree: true }), sh = C.route(park, e, byName(park, CASES[k][0][1]).id, { shade: true });
  const lands = Object.values(park.ents).filter(x => x.type === "A").map(x => (C.landAt(park, x.p) || {}).name);
  out[k] = { decodeMs: +decMs.toFixed(1), fieldMs: +fieldMs.toFixed(1), wcRank: `${wc.length} restrooms in ${wcMs.toFixed(1)} ms (cached ${wcMs2.toFixed(1)} ms)`, nearestWc: wc[0] && `${wc[0].metres} m`,
    entrySnapM: +entrySnap.toFixed(0), stepFree_vs_shade: `${sf && sf.metres} / ${sh && sh.metres}`, ridesWithLand: `${lands.filter(Boolean).length}/${lands.length}`, routes: res };
}
// shows / ranking / adapter smoke test with synthetic data
const mk = C.decode(JSON.parse(fs.readFileSync(path.join(dir, "park_mk.json"))), "mk");
const sm = byName(mk, "Space Mountain"), hm = byName(mk, "Haunted Mansion"), now = Date.parse("2026-11-28T22:00:00Z");
const F = C.field(mk, [28.4187273, -81.5811976]);
const rank = C.rankRides(mk, [{ id: sm.id, name: sm.name, status: "OPERATING", wait: 50 }, { id: hm.id, name: hm.name, status: "OPERATING", wait: 10 }, { id: "x", name: "X", status: "DOWN", wait: null }], F);
ok(rank.length === 2 && rank[0].ride.id === hm.id, "rankRides orders by walk+wait");
const shw = Object.values(mk.ents).find(x => x.type === "S");
const up = C.upcomingShows(mk, [{ id: shw.id, name: shw.name, kind: "fire", times: ["2026-11-29T01:00:00Z"] }], F, now);
ok(up.length === 1 && up[0].buffer === 30 && up[0].leaveBy === up[0].t - (up[0].walk.minutes + 30) * 60e3, "leave-by = start - walk - 30 for fireworks");
const ad = C.adaptLive({ liveData: [{ id: "a", name: "Ride", entityType: "ATTRACTION", status: "OPERATING", lastUpdated: new Date(now).toISOString(), queue: { STANDBY: { waitTime: 15 }, RETURN_TIME: { state: "AVAILABLE", returnStart: "2026-11-28T23:00:00Z" } } }] }, now);
ok(ad.rides[0].wait === 15 && ad.rides[0].ll.s === "AVAILABLE", "adaptLive maps v1 shape");
ok(C.landAt(mk, hm.p).name === "Liberty Square", "Haunted Mansion is in Liberty Square");
// stand-in park when the park file can't load: straight line x 1.35
const sp = C.synth("mk", { a: [28.4192, -81.5779, "A", "Space Mountain"], b: [28.4207, -81.5830, "A", "Haunted Mansion"] }, [28.4153, -81.5864, 28.4226, -81.5767]);
const SF = C.field(sp, [28.4180, -81.5812]), sd = C.distTo(SF, "a");
ok(sd && Math.abs(sd.metres - C.metres([28.4180, -81.5812], [28.4192, -81.5779]) * 1.35) < 2 && sd.straight, "synth park: straight line x 1.35");
ok(C.rankRides(sp, [{ id: "a", name: "A", status: "OPERATING", wait: 30 }, { id: "b", name: "B", status: "OPERATING", wait: 5 }], SF)[0].ride.id === "b", "synth park ranks rides");
ok(C.nearestPois(SF, "wc").length === 0 && C.insidePark(sp, [28.419, -81.58]), "synth park: no POIs, box outline");
// arrival-wait adjustment drives the ranking
const adj = C.rankRides(mk, [{ id: sm.id, name: sm.name, status: "OPERATING", wait: 20 }, { id: hm.id, name: hm.name, status: "OPERATING", wait: 20 }], F, { adjust: r => (r.id === hm.id ? 60 : null) });
ok(adj[0].ride.id === sm.id && adj[1].expWait === 60, "rankRides uses the adjusted arrival wait");
console.log(JSON.stringify(out, null, 1));
console.log(fail ? `${fail} FAILED` : "all core tests passed");
process.exit(fail ? 1 : 0);

/* ---------- helpers ---------- */
const open = r => r.status === "OPERATING";
function tone(r) {
  if (!open(r) || r.wait === null) return "off";
  return r.wait <= 20 ? "low" : r.wait <= 45 ? "mid" : "high";
}
const statusText = s => ({ OPERATING: "Open", DOWN: "Down", CLOSED: "Closed", REFURBISHMENT: "Refurb", STALE: "No current data" }[s] || "No data");

function badge(r) {
  const b = el("div", "wait " + (r ? tone(r) : "off"));
  if (r && open(r) && r.wait !== null) {
    b.appendChild(el("span", "n", String(r.wait)));
    b.appendChild(el("span", "u", "min"));
  } else {
    b.classList.add("t");
    b.textContent = r ? (open(r) ? "Open" : statusText(r.status)) : "No data";
  }
  return b;
}

const popPoints = rank => Math.max(0, 100 - (rank - 1) * 3);

// Ride now: popularity points minus one point per minute of waiting.
// A very popular ride with a modest wait beats a lesser ride with no wait.
function suggest(rides) {
  const c = rides.filter(r => r.rank && open(r) && r.wait !== null);
  if (!c.length) return null;
  c.forEach(r => r.score = popPoints(r.rank) - r.wait);
  c.sort((a, b) => b.score - a.score || a.rank - b.rank);
  return c[0];
}
function avgWait(rides) {
  const w = rides.filter(r => open(r) && r.wait !== null).map(r => r.wait);
  return w.length ? Math.round(w.reduce((a, b) => a + b, 0) / w.length) : null;
}


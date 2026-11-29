// Queue-Times live waits for the app, which cannot call queue-times.com from the browser (no CORS headers).
// GET /.netlify/functions/qt?park=6  (5 EPCOT, 6 Magic Kingdom, 7 Hollywood Studios, 8 Animal Kingdom; nothing else)
// Netlify's CDN keeps each answer for 2 minutes, so every visitor shares one upstream request per park per 2 minutes
// (Queue-Times itself updates every 5 minutes). Data: Powered by Queue-Times.com, https://queue-times.com/ —
// the app shows that credit wherever these waits appear.
const ALLOWED = new Set(["5", "6", "7", "8"]);

export default async (req) => {
  const park = new URL(req.url).searchParams.get("park") || "";
  if (!ALLOWED.has(park)) return new Response(JSON.stringify({ error: "park must be 5, 6, 7 or 8" }), { status: 400, headers: { "content-type": "application/json" } });
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 8000);
  try {
    const res = await fetch(`https://queue-times.com/parks/${park}/queue_times.json`, {
      headers: { accept: "application/json", "user-agent": "MagicCompanion-proxy/1.0 (fan-made WDW companion; CDN-cached 120 s)" }, signal: ac.signal
    });
    if (!res.ok) throw new Error("upstream HTTP " + res.status);
    const body = await res.text();
    JSON.parse(body);                                   // only pass on valid JSON
    return new Response(body, { status: 200, headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=60",
      "netlify-cdn-cache-control": "public, durable, max-age=120, stale-while-revalidate=120",
      "x-data-source": "Powered by Queue-Times.com (https://queue-times.com/)"
    } });
  } catch (e) {
    return new Response(JSON.stringify({ error: "Queue-Times unavailable" }), { status: 502, headers: { "content-type": "application/json", "cache-control": "no-store", "netlify-cdn-cache-control": "public, max-age=20" } });
  } finally { clearTimeout(timer); }
};

// No `config.path`: Netlify already serves this file at its default route, /.netlify/functions/qt, which the app calls.
// (Declaring a custom path inside Netlify's own /.netlify/ namespace is unnecessary and may be rejected at deploy.)

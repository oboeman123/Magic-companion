// Exploratory: can a headless browser on a GitHub runner see Disney resort prices?
import { chromium } from "playwright";
const url = process.argv[2] || "https://disneyworld.disney.go.com/resorts/pop-century-resort/rates-rooms/";
const b = await chromium.launch();
const p = await (await b.newContext({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", viewport: { width: 1280, height: 900 } })).newPage();
const hits = [];
p.on("response", async (r) => { const u = r.url(); if (/price|rate|avail|offer|room|calendar/i.test(u) && !/\.(png|jpe?g|svg|css|woff2?)(\?|$)/.test(u)) hits.push(r.status() + " " + (r.headers()["content-type"] || "") + " " + u.slice(0, 200)); });
try { await p.goto(url, { timeout: 60000, waitUntil: "networkidle" }); } catch (e) { console.log("goto error:", e.message.slice(0, 200)); }
console.log("title:", await p.title());
const t = await p.innerText("body").catch(() => "");
console.log("text:", t.slice(0, 1500).replace(/\n+/g, " | "));
console.log("dollar amounts:", (t.match(/\$\s?\d[\d,]*/g) || []).slice(0, 20));
console.log("responses:\n" + hits.slice(0, 40).join("\n"));
await p.screenshot({ path: "probe.png", fullPage: false });
await b.close();

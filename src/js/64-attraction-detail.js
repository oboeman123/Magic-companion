/* ---------- Attraction detail: hourly wait predictions (MC.rides) ---------- */
// Dates and hours are park time (Orlando), like the rest of the page.
const localDateOffset = off => addDays(dateKey(new Date()), off);
// Reduce one entity's history to two plain number arrays (time, wait). A park-day response is huge; seven of them used to be
// kept in memory as parsed JSON for the whole session. Only this compact form is kept now.
function compactSamples(ent){
  const t=[],w=[];
  const add=x=>{
    const wait=x.queue&&x.queue.STANDBY?x.queue.STANDBY.waitTime:(x.standby&&x.standby.waitTime);
    const raw=x.time||x.timestamp||x.date;
    if(!raw || typeof wait!=="number" || wait<0 || wait>600) return;
    const ms=typeof raw==="number"?raw:Date.parse(raw);
    if(ms===ms){t.push(ms);w.push(wait);}                      // ms===ms is false only for NaN
  };
  const opening=ent && ent.opening;
  if(opening && (opening.observedAt || opening.time)) add({...opening,time:opening.observedAt||opening.time});
  const hist=ent && ent.history;
  if(Array.isArray(hist)) for(let i=0;i<hist.length;i++) add(hist[i]);
  return {t,w};
}
const hourShort = h => { h = ((h % 24) + 24) % 24; return (h % 12 || 12) + (h < 12 ? "a" : "p"); };
const PHASE_LABEL = { live: "Live-tuned", today: "Today’s estimate", plan: "Planning estimate" };
// Opening-to-close bars: what was seen today (solid), predicted hours (light) with an 80% range, the best time in green,
// a Ride now / Wait until … call and a Good / Fair / Rough confidence. No history downloads: baked curves + today's waits.
function rideForecast(park, ride) {
  const sec = el("section", "ride-forecast"); sec.setAttribute("aria-label", "Waits by hour");
  const today = dateKey(new Date()), st = schedFor(park, today);
  if (st === undefined) { sec.appendChild(el("p", "chart-loading", "Loading park hours…")); return sec; }
  let ds = today;
  if (!st || Date.now() >= st.closeMs - 30 * 60e3) ds = addDays(today, 1);
  const r = ridePrediction(park, ride, ds);
  const head = el("div", "rf-head");
  head.appendChild(el("h3", "", ds === today ? "Today’s waits by hour" : `Tomorrow’s waits by hour`));
  if (r) head.appendChild(el("span", "rf-phase ph-" + r.phase, PHASE_LABEL[r.phase]));
  sec.appendChild(head);
  if (!r) {
    sec.appendChild(el("p", "note", schedFor(park, ds) === undefined ? "Loading park hours…" : !schedFor(park, ds) ? `${park.name} has no hours posted for ${ds === today ? "today" : "tomorrow"}.`
      : "There isn’t enough recent history for this attraction to predict its waits yet. Predictions start once it has posted waits on at least three days."));
    return sec;
  }
  const b = r.best;
  if (b && b.call) {
    const call = el("div", "rf-call call-" + b.code);
    call.appendChild(el("b", "", b.call));
    if (b.why) call.appendChild(el("span", "", b.why));
    else if (b.code === "plan" && r.current == null && ds === today && ride.status !== "OPERATING") call.appendChild(el("span", "", statusText(ride.status) + " right now"));
    sec.appendChild(call);
  }
  const actual = {}; r.actual.forEach(a => { actual[a.hour] = a.wait; });
  const nowH = r.now, curHour = r.openNow ? Math.floor(nowH) : null, best = new Set((b && b.best || []).map(x => x.hour));
  const vals = r.pred.map(p => Math.max(p.hi || 0, p.wait || 0, actual[p.hour % 24] || 0)).concat([r.current || 0]);
  const max = Math.max(20, ...vals);
  const chart = el("div", "rf-chart");
  chart.style.setProperty("--n", r.pred.length);
  let desc = [];
  r.pred.forEach(p => {
    const h = p.hour, past = nowH != null && h + 1 <= nowH, isNow = curHour === h % 24 && r.openNow;
    const seen = isNow && r.current != null ? r.current : past ? actual[h % 24] : null;
    const col = el("div", "rf-col" + (past ? " rf-past" : isNow ? " rf-now" : " rf-future") + (best.has(h) && !past ? " rf-best" : "") + (past && seen == null ? " rf-nodata" : ""));
    const v = seen != null ? seen : p.wait;
    col.appendChild(el("span", "rf-val", v == null ? "–" : String(v)));
    const track = el("div", "rf-track");
    if (!past && p.lo != null && p.hi != null && !isNow) { const bd = el("i", "rf-band"); bd.style.bottom = (p.lo / max * 100) + "%"; bd.style.height = Math.max(2, (p.hi - p.lo) / max * 100) + "%"; track.appendChild(bd); }
    const bar = el("i", "rf-bar"); bar.style.height = (v == null ? 2 : Math.max(3, v / max * 100)) + "%"; track.appendChild(bar);
    col.appendChild(track);
    col.appendChild(el("span", "rf-hr", isNow ? "now" : hourShort(h)));
    col.title = `${MC.rides.util.fmtHour(h)}: ${seen != null ? (isNow ? "posted now " : "seen ") + seen + " min" : v == null ? "no estimate" : "about " + p.wait + " min (likely " + p.lo + "–" + p.hi + ")"}`;
    desc.push(col.title);
    chart.appendChild(col);
  });
  chart.setAttribute("role", "img"); chart.setAttribute("aria-label", "Waits by hour. " + desc.join(". "));
  sec.appendChild(chart);
  sec.appendChild(el("div", "rf-legend", (r.openNow ? "Solid: seen today · " : "") + "Light: predicted · Thin bar: likely range · Green: best time"));
  sec.appendChild(el("p", "rf-conf conf-" + r.conf.word.toLowerCase(), `Confidence: ${r.conf.word}. ${r.conf.note}.`));
  sec.appendChild(el("p", "note rf-note", "Posted standby waits, rounded to 5 minutes. Predictions come from this ride’s waits over the last week on days with the same closing time, scaled by the crowd forecast" + (r.phase === "live" ? " and tuned to the waits seen today." : ".")));
  return sec;
}
async function openRide(park, ride, opener){
  const body=$("sheetBody");body.innerHTML="";$("sheetTitle").textContent=ride.name;
  $("sheetSub").textContent=`${park.name} · ${ride.status==="DOWN"?downText(ride):statusText(ride.status)}${ride.wait!==null?` · ${ride.wait} min wait`:""}${ride.single!==null&&ride.single!==undefined&&open(ride)?` · single rider ${ride.single} min`:""}`;
  const ri=rideInfo(ride);
  if(ri&&(ri.i.length||ri.d)){const top=el("div","ride-top");if(ri.i.length)top.appendChild(photoGallery(ri.i.map(x=>disneyImg(x,800,450)),ride.name));if(ri.d)top.appendChild(el("p","ride-about",ri.d));if(ri.h)top.appendChild(el("span","ride-height","📏 Height: "+ri.h.replace(/(\d)in/,"$1 in").replace(/(\d)cm/,"$1 cm")));body.appendChild(top);}
  const today=[llText(ride)&&"⚡ "+llText(ride),hoursText(park,ride)].filter(Boolean);
  if(today.length||ride.status==="DOWN"){const t=el("div","ride-today");today.forEach(x=>t.appendChild(el("div","",x)));if(ride.status==="DOWN")t.appendChild(watchBtn(park,ride));body.appendChild(t);}
  // (the current and single-rider waits are in the line under the title, so there is no separate stats box)
  body.appendChild(rideForecast(park,ride));
  const actions=el("div","acts");const map=actBtn("https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(ride.name+" Walt Disney World "+park.name),"Show on the park map",`Where ${ride.name} is, and how far a walk from you`);map.removeAttribute("target");map.addEventListener("click",e=>{e.preventDefault();closeSheet(true);openMap(park,ride.id,opener);});actions.appendChild(map);body.appendChild(actions);
  showSheet(opener);
}

function parkTimeLabel(iso){
  if(!iso) return "Time not posted";
  const d=new Date(iso); return Number.isNaN(d.getTime())?"Time not posted":parkTime(d);
}
// Smooth-scroll to a section of the park page. Off-screen cards are drawn lazily (content-visibility) using an estimated
// height, so the first trip can stop a little short; once the scroll settles, nudge it exactly into place.
function jumpToSection(id){
  const t=$(id); if(!t) return;
  const calm=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
  t.scrollIntoView({behavior:calm?"auto":"smooth",block:"start"});
  let done=false;
  const settle=()=>{ if(done) return; done=true; if(Math.abs(t.getBoundingClientRect().top-84)<160) t.scrollIntoView({block:"start"}); };   // 84 = scroll-margin-top; ignore if the person scrolled elsewhere
  window.addEventListener("scrollend",settle,{once:true});
  setTimeout(settle,1500);
}
function renderParkIdentity(park,d){
  const host=$("parkHero"); host.innerHTML="";
  const rides=d.rides||[], waits=rides.filter(r=>open(r)&&r.wait!==null).map(r=>r.wait);
  const avg=avgWait(rides), openCount=rides.filter(open).length;
  const hero=el("section",`park-hero ${park.theme}`); hero.dataset.mark=park.icon;
  const top=el("div","hero-top"),icon=el("div","park-icon",park.icon),titles=el("div");
  titles.appendChild(el("div","eyebrow","Walt Disney World · Park guide")); titles.appendChild(el("h2","",park.name)); titles.appendChild(el("p","tagline",park.tagline));
  top.append(icon,titles); hero.appendChild(top); hero.appendChild(el("p","park-history",park.history));
  const metrics=el("div","hero-metrics");
  [[avg===null?"–":`${avg}m`,"Average posted wait"],[`${openCount}/${rides.length}`,"Attractions operating"],[waits.length?`${Math.min(...waits)}m`:"–","Shortest posted wait"]].forEach(([v,k])=>{const m=el("div","hero-metric");m.appendChild(el("b","",v));m.appendChild(el("span","",k));metrics.appendChild(m);});
  hero.appendChild(metrics); host.appendChild(hero);
  const hb = hereBanner(park); if (hb) host.appendChild(hb);
  host.appendChild(crowdCard(park));
  const tc = todayCard(park); if (tc) host.appendChild(tc);
  const jumps=el("nav","park-jumps"); jumps.setAttribute("aria-label","Park guide sections");
  [["🎢","Attractions","park-attractions"],["🎭","Shows & entertainment","park-shows"],["🍽️","Dining & quick service","park-dining"],["🛍️","Shops","park-shops"]].forEach(([ic,label,id])=>{const a=el("a","",`${ic} ${label}`);a.href=`#${id}`;a.addEventListener("click",e=>{e.preventDefault();jumpToSection(id);});jumps.appendChild(a);}); host.appendChild(jumps);
  // previous / next park buttons (built here directly instead of being bolted on afterwards by a page-wide MutationObserver)
  const idx=PARKS.indexOf(park), prevP=PARKS[(idx+PARKS.length-1)%PARKS.length], nextP=PARKS[(idx+1)%PARKS.length];
  const bar=el("div","park-swipe-controls");
  const prev=el("button","",`← ${prevP.name}`); prev.type="button"; prev.onclick=()=>{location.hash=prevP.slug;};
  const next=el("button","",`${nextP.name} →`); next.type="button"; next.onclick=()=>{location.hash=nextP.slug;};
  bar.append(prev,el("span","park-position",`${idx+1} OF ${PARKS.length} PARKS`),next);
  host.appendChild(bar);
}
function renderParkExtras(park,d){
  const out=$("parkExtras"), dir=directory[park.id]||{}, dirLoading=!directory[park.id]&&!!dirBusy[park.id];
  const addSection=(id,icon,title,sub,items,empty)=>{
    const sec=el("section","park-section");sec.id=id;const head=el("div","park-section-head");head.appendChild(el("h3","",`${icon} ${title}`));head.appendChild(el("span","",sub));sec.appendChild(head);
    if(!items.length)sec.appendChild(el("div","park-empty",empty));
    else{const grid=el("div","park-feature-grid");items.forEach(item=>{const card=item.mdx?restLink("park-feature",park,item.rest||item.name):el("article","park-feature"),ic=item.img?Object.assign(el("img","pf-thumb"),{src:item.img,alt:"",loading:"lazy",decoding:"async",referrerPolicy:"no-referrer",onerror(){this.replaceWith(el("div","pf-icon",item.icon||icon));}}):el("div","pf-icon",item.icon||icon),info=el("div");info.appendChild(el("strong","",item.name));info.appendChild(el("small","",item.detail||"Park location · Check operating details in the official app"));if(item.desc)info.appendChild(el("small","pf-desc",item.desc));card.append(ic,info);grid.appendChild(card);});sec.appendChild(grid);}
    out.appendChild(sec);
  };
  // icon from the same classifier as the Shows page (the old name test missed "Happily Ever After", "Luminous", etc.)
  const shows=(d.shows||[]).map(s=>{const ri=rideInfo(s);return{name:s.name,icon:s.kind==="fire"?"🎆":s.kind==="parade"?"🎉":"🎭",detail:s.times.map(parkTimeLabel).join(" · "),img:ri&&ri.i.length?disneyImg(ri.i[0],160,120):"",desc:ri&&ri.d||""};});
  addSection("park-shows","🎭","Shows & entertainment","Live schedule",shows,"No showtimes are currently posted for this park. Check again closer to showtime.");
  const liveDining=d.dining||[], directoryDining=dir.dining||[];
  const diningById=new Map(liveDining.map(r=>[r.id,r]));
  const diningNames=new Map();
  [...directoryDining,...liveDining].forEach(r=>{const live=diningById.get(r.id)||r;diningNames.set(r.id||norm(r.name),live);});
  const dining=Array.from(diningNames.values()).map(r=>{const waits=Object.values(r.avail||{});return {name:r.name,rest:r,icon:"🍴",mdx:true,detail:waits.length?`Walk-up availability: ${Math.min(...waits)} min`:(r.status==="OPERATING"?"Open/listed dining location · No walk-up wait posted":"Dining location · Check service and hours")};});
  addSection("park-dining","🍽️","Dining & quick service","Restaurants, snacks and counter service",dining,"Dining listings are not available right now. Refresh to try again.");
  const shops=(dir.shops||[]).map(x=>({name:x.name,icon:"🛍️",detail:"Retail location · Availability and hours may vary"}));
  addSection("park-shops","🛍️","Shops & merchandise","Retail locations",shops,dirLoading?"Loading the park directory…":"The park directory did not return shop listings. This section will populate when retail entities are available from the park directory.");
}

let detailParkId = null;
function fillSummary(rides) {
  const waits = rides.filter(r => open(r) && r.wait !== null).map(r => r.wait), avg = avgWait(rides);
  $("summary").innerHTML = "";
  [`${rides.filter(open).length} of ${rides.length} open`,
   avg !== null ? `Average wait ${avg} min` : "",
   waits.length ? `Longest ${Math.max(...waits)} min` : ""].filter(Boolean)
    .forEach(t => $("summary").appendChild(el("span", "", t)));
}
// After a refresh, update the live parts of the page you're on instead of rebuilding it, so "Analyze today's waits"
// results, the photo you're looking at and the menu tab you picked stay put. Anything else gets a normal redraw.
function refreshLivePage() {
  const park = currentPark();
  if (park) {
    const d = data[park.id], host = $("rideItems");
    if (d && !d.err && host && host.dataset.park === park.id && document.querySelector("#out .intel-panel")) {
      stamp(); renderTabs(park);
      renderParkIdentity(park, d); fillSummary(d.rides); renderRideList(park); fillParkExtras(park);
      return;
    }
  } else if (isRest() && $("rpWait")) {
    const f = findRest(safeDecode(location.hash.slice(3)));
    if (f) { stamp(); $("rpWait").replaceWith(restWaitCard(f.park, f.r)); return; }
  }
  render();
}
function renderDetail(park) {
  if (detailParkId !== park.id) { $("q").value = ""; detailParkId = park.id; }   // a search for one park's ride doesn't carry to the next
  const d = data[park.id];
  const out = $("out");
  out.innerHTML = "";
  $("parkHero").innerHTML = "";   // otherwise the previous park's banner stayed on screen above a loading or error message
  if (!d) { out.appendChild(el("div", "msg", "Loading…")); $("summary").textContent = ""; return; }
  if (d.err && !d.rides.length) { out.appendChild(el("div", "msg err", d.err)); $("summary").textContent = ""; return; }
  renderParkIdentity(park,d);
  if (d.err) out.appendChild(el("div", "stale", `Showing the last waits that loaded${fetchedAt ? " (" + clock(fetchedAt) + ")" : ""}. ${d.err}`));

  const rides = d.rides;
  const waits = rides.filter(r => open(r) && r.wait !== null).map(r => r.wait);
  const avg = avgWait(rides);
  fillSummary(rides);

  const parkMap = el("a", "rmap", `🗺️ Open the ${park.name} map`);
  parkMap.href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("Walt Disney World " + park.name + " attractions");
  parkMap.addEventListener("click", e => { e.preventDefault(); openMap(park, null, parkMap); });
  out.appendChild(parkMap);

  // Current conditions are immediate; historical comparisons load only when requested.
  const intel=el("section","intel-panel");
  const intelHead=el("div","intel-top"), intelTitle=el("div");
  intelTitle.appendChild(el("h3","","Wait-time intelligence"));
  intelTitle.appendChild(el("p","","Compare live waits with typical daily wait patterns."));
  intelHead.appendChild(intelTitle);
  const analyze=el("button","intel-btn","Analyze today's waits"); analyze.type="button";
  intelHead.appendChild(analyze); intel.appendChild(intelHead);
  const liveStats=el("div","intel-stats");
  const shortest=waits.length?Math.min(...waits):null;
  // (the banner above already shows the average, shortest wait and rides open, so they aren't repeated here)
  const intelResults=el("div","intel-results");intel.appendChild(intelResults);
  intel.appendChild(el("p","intel-note","Historical comparison uses daily standby averages and medians from the previous seven completed park days. It is a guide, not a forecast; posted waits can change quickly."));
  analyze.addEventListener("click",async()=>{
    analyze.disabled=true;analyze.textContent="Analyzing…";intelResults.innerHTML="";
    intelResults.appendChild(el("p","chart-loading","Comparing current waits with daily summaries from recent completed park days…"));
    try{
      const from=localDateOffset(-7),to=localDateOffset(-1);
      const dailyEntities=await loadParkDailyHistory(park,from,to);
      const limit=await historyEarliest(), shownFrom=from<limit?limit:from;   // the range actually used, after the window is applied
      const comparisons=[];
      const byId=new Map(),byName=new Map();    // look rides up directly instead of scanning every entity for every ride
      dailyEntities.forEach(ent=>{byId.set(ent.id,ent);const n=norm(ent.name);if(!byName.has(n))byName.set(n,ent);});
      rides.filter(r=>open(r)&&r.wait!==null).forEach(ride=>{
        const match=(ride.id&&byId.get(ride.id))||byName.get(norm(ride.name));
        const days=(match&&Array.isArray(match.days)?match.days:[]).filter(day=>day&&day.standby&&typeof day.standby.mean==="number"&&day.operatingMinutes>0);
        if(days.length>=2){
          const typical=days.reduce((sum,day)=>sum+day.standby.mean,0)/days.length;
          const median=days.reduce((sum,day)=>sum+day.standby.p50,0)/days.length;
          comparisons.push({...ride,typical:Math.round(typical),median:Math.round(median),count:days.length,delta:Math.round(ride.wait-typical)});
        }
      });
      intelResults.innerHTML="";
      if(!comparisons.length){intelResults.appendChild(el("p","note","There aren't enough daily historical summaries to make a useful comparison. Try again later or check an individual attraction's hourly chart."));}
      else{
        const below=comparisons.filter(x=>x.delta<=-5).sort((a,b)=>a.delta-b.delta).slice(0,3);
        const above=comparisons.filter(x=>x.delta>=10).sort((a,b)=>b.delta-a.delta).slice(0,3);
        const addGroup=(label,items,good)=>{if(!items.length)return;intelResults.appendChild(el("h4","",label));items.forEach(x=>{const row=el("div","intel-row"),left=el("div");left.appendChild(el("strong","",x.name));left.appendChild(el("small","",`Now ${x.wait} min · typical daily average ${x.typical} min · daily median ${x.median} min · ${x.count} days`));row.appendChild(left);row.appendChild(el("span",good?"intel-good":"intel-warn",`${x.delta>0?"+":""}${x.delta} min`));intelResults.appendChild(row);});};
        addGroup("Better-than-usual waits",below,true);addGroup("Longer-than-usual waits",above,false);
        if(!below.length&&!above.length)intelResults.appendChild(el("p","note","Most rides with enough daily history are close to their typical daily average."));
        intelResults.appendChild(el("p","intel-note",`Compared ${comparisons.length} attractions using available daily summaries from ${shownFrom} through ${to}${shownFrom>from?` (ThemeParks.wiki shares history only back to ${shownFrom} without a higher-tier API key)`:""}. Days without recorded data are excluded; at least two days are required per attraction.`));
      }
    }catch(err){intelResults.innerHTML="";intelResults.appendChild(el("p","note",err.message||"Could not load historical wait data."));}
    finally{analyze.disabled=false;analyze.textContent="Analyze again";}
  });
  out.appendChild(intel);
  const attractionHead=el("section","park-section"); attractionHead.id="park-attractions"; const ah=el("div","park-section-head"); ah.appendChild(el("h3","",`${park.icon} Attractions & wait times`)); ah.appendChild(el("span","", "Live posted waits")); attractionHead.appendChild(ah); out.appendChild(attractionHead);
  // Two stable containers. Searching or sorting rewrites only the ride list; the hero, the Analyze results and the
  // shows/dining/shops sections stay put (before, every keystroke rebuilt ~3,500 nodes and wiped the Analyze results).
  const listHost = el("div"); listHost.id = "rideItems"; listHost.dataset.park = park.id; out.appendChild(listHost);
  const extrasHost = el("div"); extrasHost.id = "parkExtras"; extrasHost.dataset.park = park.id; out.appendChild(extrasHost);
  renderRideList(park);
  renderParkExtras(park, d);
  ensureDirectory(park);
  prefetchRestBlobs();   // its dining list links to restaurant pages
}

// Search / sort / hide-closed changed: redraw only the ride list.
function filterRides(park) {
  const host = $("rideItems");
  if (host && host.dataset.park === park.id && data[park.id]) renderRideList(park);
  else renderDetail(park);
}
// Disney's description, photos and height requirement for a ride or show (RIDES, saved by dining_refresh.py).
const rideInfo = r => (r && r.id && RIDES.byId[r.id]) || null;
const disneyImg = (path, w, h) => `https://cdn1.parksmedia.wdprapps.disney.com/resize/mwImage/1/${w}/${h}/75/${path}`;
function photoGallery(urls, name) {
  const hero = el("div", "rp-hero"), gal = el("div", "rp-gal");
  gal.setAttribute("role", "group"); gal.setAttribute("aria-label", `Photos of ${name}`);
  urls.forEach((u, i) => { const im = el("img"); im.src = u; im.alt = `${name}, photo ${i + 1} of ${urls.length}`; im.loading = i ? "lazy" : "eager"; im.referrerPolicy = "no-referrer"; im.onerror = () => im.remove(); gal.appendChild(im); });
  hero.appendChild(gal);
  if (urls.length > 1) {
    const dots = el("div", "rp-dots"); urls.forEach((_, i) => dots.appendChild(el("i", i ? "" : "on")));
    gal.addEventListener("scroll", debounce(() => { const i = Math.round(gal.scrollLeft / Math.max(1, gal.clientWidth)); [...dots.children].forEach((d, j) => d.classList.toggle("on", i === j)); }, 40));
    hero.appendChild(dots);
  }
  return hero;
}
function renderRideList(park) {
  const host = $("rideItems"), rides = data[park.id].rides;
  host.innerHTML = "";
  const q = $("q").value.trim().toLowerCase();
  const hide = $("hideClosed").checked;
  const sort = $("sort").value;
  const list = rides.filter(r => (!q || r.name.toLowerCase().includes(q)) && (!hide || open(r)));
  const rk = r => r.rank === null ? 999 : r.rank;
  list.sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name);
    if (sort === "popular") return rk(a) - rk(b) || a.name.localeCompare(b.name);
    if (open(a) !== open(b)) return open(a) ? -1 : 1;
    const aw = a.wait === null ? -1 : a.wait, bw = b.wait === null ? -1 : b.wait;
    if (aw !== bw) return sort === "shortest" ? aw - bw : bw - aw;
    return a.name.localeCompare(b.name);
  });
  if (!list.length) {
    host.appendChild(el("div", "msg", rides.length ? "No rides match. Clear the search or show closed rides."
      : "No live data for this park right now. Try again in a few minutes."));
    return;
  }
  const ul = el("ul");
  list.forEach(r => {
    const li = el("li", "tap"), btn = el("button", "rowbtn");
    btn.type = "button"; btn.setAttribute("aria-label", `${r.name}: ${!open(r) ? statusText(r.status) : r.wait === null ? "open, no wait posted" : r.wait + " minute wait"}. Photos, details and waits by hour`);
    btn.addEventListener("click", () => openRide(park, r, btn));
    btn.appendChild(badge(r));
    const info = el("div", "info"), ri = rideInfo(r);
    info.appendChild(el("div", "name", r.name));
    if (ri && ri.d) info.appendChild(el("div", "ride-desc", ri.d));
    const bits = [];
    if (open(r) && r.wait === null) bits.push("Open, no wait posted");
    if (r.single !== null && open(r)) bits.push(`Single rider ${r.single} min`);
    const dt = downText(r), ht = hoursText(park, r), lt = llText(r);
    if (dt) bits.unshift(dt);
    if (ht) bits.push(ht);
    if (bits.length) info.appendChild(el("div", "meta", bits.join(" · ")));
    if (lt) info.appendChild(el("div", "meta ll-line", "⚡ " + lt));
    const vu = rideVsUsual(park, r), tr = rideTrend(park, r);
    if ((vu && Math.abs(vu.delta) >= 5) || (tr && tr.dir !== "flat")) {
      const line = el("div", "meta ride-signal");
      if (vu && Math.abs(vu.delta) >= 5) line.appendChild(el("span", "vs-usual " + (vu.delta < 0 ? "better" : "worse"), `${vu.delta < 0 ? "−" : "+"}${Math.abs(vu.delta)} vs usual`));
      if (tr && tr.dir !== "flat") line.appendChild(el("span", "trend t-" + tr.dir, tr.dir === "up" ? "↑ rising" : "↓ falling"));
      info.appendChild(line);
    }
    btn.appendChild(info);
    if (ri && ri.i.length) {
      const im = el("img", "ride-thumb"); im.src = disneyImg(ri.i[0], 160, 120); im.alt = ""; im.width = 64; im.height = 48;
      im.loading = "lazy"; im.decoding = "async"; im.referrerPolicy = "no-referrer"; im.onerror = () => im.remove();
      btn.appendChild(im);
    }
    li.appendChild(btn);
    if (r.status === "DOWN") li.appendChild(watchBtn(park, r));
    ul.appendChild(li);
  });
  host.appendChild(ul);
}
// The directory arrived after the page was drawn: refill just the extras.
function fillParkExtras(park) {
  const host = $("parkExtras");
  if (!host || host.dataset.park !== park.id || !data[park.id]) return;
  host.innerHTML = "";
  renderParkExtras(park, data[park.id]);
}

function pageName() {
  const park = currentPark();
  return park ? park.name : isRest() ? "Restaurant" : isDining() ? "Restaurants" : isShows() ? "Parades, shows & fireworks" : isPlanner() ? "Trip planner"
    : isGo() ? "Should I go?" : isCalendar() ? "Crowd calendar" : "All parks";
}
function stamp() {
  // While a refresh is running say so, even when earlier (saved) data is on screen.
  $("updated").textContent = loading ? (fetchedAt ? `${pageName()} · updating (last ${clock(fetchedAt)})…` : "Updating…")
    : fetchedAt ? `${pageName()} · updated ${clock(fetchedAt)}` : "Not updated";
}
function render() {
  leaveRetiredRoute();
  const park = currentPark(), dining = isDining(), shows = isShows(), rest = isRest();
  const planner = isPlanner(), go = isGo(), calendar = isCalendar();
  const localPage = planner || rest || go || calendar;
  renderTabs(park);
  $("detail").hidden = !park;
  $("dining").hidden = !dining;
  $("shows").hidden = !shows;
  $("wx").hidden = !!park || dining || shows || localPage;
  $("hours").hidden = !!park || dining || shows || localPage;
  $("bestPark").hidden = $("hours").hidden;
  stamp();
  if (park) renderDetail(park);
  else if (rest) renderRestPage();
  else if (dining) renderDining();
  else if (shows) renderShows();
  else if (planner) renderPlanner();
  else if (go) renderGo();
  else if (calendar) renderCalendar();
  else { renderHours(); renderWeather(); renderGlance(); }
}


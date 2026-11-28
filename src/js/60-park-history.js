/* ---------- Daily park history for wait-time intelligence ---------- */
const parkDailyCache = {};
// Never asks for days before the readable window; if the API still says the start is later, retries once from the date it names.
async function loadParkDailyHistory(park, from, to){
  const floor=await historyEarliest();
  if(from<floor) from=floor;
  try{ return await fetchDailyRange(park,from,to); }
  catch(e){ if(e.windowExceeded && e.earliest && e.earliest>from) return fetchDailyRange(park,e.earliest,to); throw e; }
}
async function fetchDailyRange(park, from, to){
  const key=`${park.id}|${from}|${to}`;
  const cached=parkDailyCache[key];
  if(cached && Date.now()-cached.at<10*60*1000) return cached.entities;
  let url=`${BASE}/entity/${park.id}/history/daily?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const entitiesById=new Map();
  let pages=0;
  while(url && pages<10){
    const res=await request(url,true);
    if(res.status===429){const retry=res.headers.get("Retry-After");throw new Error(`The ThemeParks.wiki history limit has been reached. Try again in ${retry&&/^\d+$/.test(retry)?Math.max(1,Math.ceil(+retry/60))+" min":"a little while"}.`);}
    if(res.status===403) throw await windowError(res,"That date range");
    if(!res.ok) throw new Error(`Daily wait summaries are unavailable right now (HTTP ${res.status}).`);
    const json=await res.json();
    (Array.isArray(json.entities)?json.entities:[]).forEach(ent=>{
      if(!ent || !ent.id) return;
      const prior=entitiesById.get(ent.id)||{id:ent.id,name:ent.name,days:[]};
      prior.name=ent.name||prior.name;
      (Array.isArray(ent.days)?ent.days:[]).forEach(day=>{if(!prior.days.some(d=>d.date===day.date))prior.days.push(day);});
      entitiesById.set(ent.id,prior);
    });
    url=json.next||null;
    pages++;
  }
  if(url) throw new Error("The daily history response had more pages than expected. Please try again.");
  const entities=Array.from(entitiesById.values());
  parkDailyCache[key]={at:Date.now(),entities};
  return entities;
}


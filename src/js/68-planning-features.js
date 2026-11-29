/* ---------- Magic Companion: trip planner (saved locally) ---------- */
const APP_STORAGE_KEY = "magicCompanion.local.v1";
// Saved trips live under this key. The state used to also hold completedQuests, collections, foodLog and posts for the
// Challenges, Collections, Community and Food passport pages, which were removed. Older saved states still load: only
// trips and activeTripId are read (each checked, so a damaged entry can't break the planner). The first time an old
// state is found, the retired entries are moved, untouched, to RETIRED_STORAGE_KEY (nothing reads it) so nobody's notes
// are destroyed, and the planner key is rewritten without them.
const RETIRED_STORAGE_KEY = "magicCompanion.retired.v1";
const RETIRED_STATE_KEYS = ["completedQuests", "collections", "foodLog", "posts"];
function loadCompanionState(){
  const blank={trips:[],activeTripId:null};
  let raw;
  try{raw=JSON.parse(localStorage.getItem(APP_STORAGE_KEY)||"{}");}catch(e){return blank;}
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return blank;
  const trips=(Array.isArray(raw.trips)?raw.trips:[]).filter(t=>t&&typeof t==="object"&&!Array.isArray(t)).map(t=>({...t,
    id:typeof t.id==="string"&&t.id?t.id:newId(),
    name:typeof t.name==="string"&&t.name?t.name:"My Disney trip",
    date:typeof t.date==="string"?t.date:"",
    park:typeof t.park==="string"?t.park:"all",
    items:(Array.isArray(t.items)?t.items:[]).filter(x=>x&&typeof x==="object"&&typeof x.name==="string").map(x=>({...x,id:typeof x.id==="string"&&x.id?x.id:newId()}))}));
  const state={trips,activeTripId:trips.some(t=>t.id===raw.activeTripId)?raw.activeTripId:(trips[0]?trips[0].id:null)};
  if(RETIRED_STATE_KEYS.some(k=>k in raw)){
    try{
      const old=RETIRED_STATE_KEYS.filter(k=>Array.isArray(raw[k])&&raw[k].length);
      if(old.length&&!localStorage.getItem(RETIRED_STORAGE_KEY)){const keep={savedAt:new Date().toISOString()};old.forEach(k=>keep[k]=raw[k]);localStorage.setItem(RETIRED_STORAGE_KEY,JSON.stringify(keep));}
      localStorage.setItem(APP_STORAGE_KEY,JSON.stringify(state));
    }catch(e){/* Storage may be disabled or full; the planner still works from memory. */}
  }
  return state;
}
let companion=loadCompanionState();
function saveCompanion(){try{localStorage.setItem(APP_STORAGE_KEY,JSON.stringify(companion));}catch(e){/* Storage may be disabled or full. */}}
function newId(){return (window.crypto&&crypto.randomUUID)?crypto.randomUUID():"mc-"+Date.now()+"-"+Math.random().toString(36).slice(2,8);}
function makeFeaturePage(kicker,title,desc){
  const page=el("div","feature-page");
  const hero=el("section","feature-hero");
  hero.appendChild(el("div","eyebrow",kicker));
  hero.appendChild(el("h2","",title));
  hero.appendChild(el("p","",desc));
  page.appendChild(hero);
  return page;
}
function featurePanel(title,desc){
  const box=el("section","feature-panel");
  if(title) box.appendChild(el("h3","",title));
  if(desc) box.appendChild(el("p","feature-muted",desc));
  return box;
}
function featureInput(label,id,type,value,placeholder){
  const l=el("label","",label), i=el("input");
  i.id=id;i.type=type||"text";if(value!==undefined)i.value=value;if(placeholder)i.placeholder=placeholder;
  l.appendChild(i);return l;
}
function featureSelect(label,id,options){
  const l=el("label","",label),s=el("select");s.id=id;
  options.forEach((o)=>{const op=el("option","",typeof o==="string"?o:o.label);op.value=typeof o==="string"?o:o.value;s.appendChild(op);});
  l.appendChild(s);return l;
}
function makeFeatureButton(label,fn,kind){const b=el("button","feature-btn"+(kind?" "+kind:""),label);b.type="button";b.addEventListener("click",fn);return b;}
function showFeatureMessage(box,message){box.appendChild(el("div","feature-empty",message));}
function currentTrip(){return companion.trips.find(t=>t.id===companion.activeTripId)||companion.trips[0]||null;}
function addTripStop(trip,stop){if(!trip.items)trip.items=[];trip.items.push({id:newId(),done:false,...stop});saveCompanion();renderPlanner();}
function renderPlanner(keepDraft){
  // Ticking or removing a stop re-draws the page; keep whatever the person was typing in the forms (create/add clear them on purpose).
  const drafts={};
  if(keepDraft)["tripName","tripDate","tripPark","stopName","stopTime","stopType","stopPark"].forEach(id=>{const f=$(id);if(f)drafts[id]=f.value;});
  const out=$("out");out.innerHTML="";
  const page=makeFeaturePage("PLAN YOUR VISIT","Your Disney day, your way","Build an itinerary before you arrive, then check off experiences as you go. Your plans are saved in this browser.");
  const create=featurePanel("Create a trip","Start with a date and a park. You can add attractions, dining, shows and your own custom stops.");
  const form=el("div","feature-form");
  form.appendChild(featureInput("Trip name","tripName","text","My Disney day","e.g. EPCOT weekend"));
  form.appendChild(featureInput("Visit date","tripDate","date",dateKey(new Date())));
  form.appendChild(featureSelect("Main park","tripPark",[{value:"all",label:"Multiple parks / not decided"},...PARKS.map(p=>({value:p.id,label:p.name}))]));
  form.appendChild(makeFeatureButton("Create trip",()=>{
    const name=$("tripName").value.trim()||"My Disney trip",date=$("tripDate").value||dateKey(new Date()),park=$("tripPark").value;
    const trip={id:newId(),name,date,park,items:[],createdAt:new Date().toISOString()};
    companion.trips.unshift(trip);companion.activeTripId=trip.id;saveCompanion();renderPlanner();
  }));
  create.appendChild(form);page.appendChild(create);
  if(!companion.trips.length){showFeatureMessage(page,"No trips yet. Create your first itinerary above.");out.appendChild(page);return;}
  const trip=currentTrip();
  const choose=featurePanel("Your itinerary", "Select a saved trip, add stops and track what you complete.");
  const selectRow=el("div","feature-row");
  const sel=el("select","feature-select");sel.setAttribute("aria-label","Select saved trip");
  companion.trips.forEach(t=>{const op=el("option","",`${t.name} · ${t.date}`);op.value=t.id;op.selected=t.id===trip.id;sel.appendChild(op);});
  sel.addEventListener("change",()=>{companion.activeTripId=sel.value;saveCompanion();renderPlanner(true);});
  selectRow.appendChild(sel);selectRow.appendChild(makeFeatureButton("Delete trip",()=>{if(!confirm("Delete this trip and its itinerary?"))return;companion.trips=companion.trips.filter(t=>t.id!==trip.id);companion.activeTripId=companion.trips[0]?.id||null;saveCompanion();renderPlanner(true);},"danger"));
  choose.appendChild(selectRow);
  const park=PARKS.find(p=>p.id===trip.park);
  choose.appendChild(el("p","feature-muted",`${trip.date} · ${park?park.name:"Multiple parks / not decided"} · ${(trip.items||[]).filter(x=>x.done).length} of ${(trip.items||[]).length} stops completed`));
  const pct=(trip.items||[]).length?Math.round(trip.items.filter(x=>x.done).length/trip.items.length*100):0;
  const progress=el("div","feature-progress"),fill=el("i");fill.style.width=pct+"%";progress.appendChild(fill);choose.appendChild(progress);
  page.appendChild(choose);

  const add=featurePanel("Add an experience","Add a planned attraction, meal, show, resort stop or anything else.");
  const af=el("div","feature-form");
  af.appendChild(featureInput("Experience","stopName","text","","e.g. Haunted Mansion"));
  af.appendChild(featureInput("Time (optional)","stopTime","time",""));
  af.appendChild(featureSelect("Type","stopType",["Attraction","Dining","Show / fireworks","Resort","Photo spot","Other"]));
  af.appendChild(featureSelect("Park / area","stopPark",[{value:"inherit",label:park?park.name:"Use trip's main park"},{value:"all",label:"Other / multiple parks"},...PARKS.filter(p=>p.id!==trip.park).map(p=>({value:p.id,label:p.name}))]));
  af.appendChild(makeFeatureButton("Add to itinerary",()=>{
    const name=$("stopName").value.trim();if(!name){$("stopName").focus();return;}
    const pid=$("stopPark").value==="inherit"?trip.park:$("stopPark").value;
    addTripStop(trip,{name,time:$("stopTime").value,type:$("stopType").value,park:pid});
  }));
  add.appendChild(af);page.appendChild(add);

  const stops=featurePanel("Planned stops");
  if(!(trip.items||[]).length)showFeatureMessage(stops,"Your itinerary is empty. Add your first experience above.");
  (trip.items||[]).forEach(item=>{
    const row=el("div","feature-item"+(item.done?" completed":""));const cb=el("input");cb.type="checkbox";cb.checked=!!item.done;cb.setAttribute("aria-label","Mark "+item.name+" complete");
    cb.addEventListener("change",()=>{item.done=cb.checked;saveCompanion();renderPlanner(true);});row.appendChild(cb);
    const grow=el("div","grow");grow.appendChild(el("strong","",item.name));const pp=PARKS.find(p=>p.id===item.park);
    grow.appendChild(el("small","",[item.time,item.type,pp?pp.name:item.park==="all"?"Other / multiple parks":""].filter(Boolean).join(" · ")));
    row.appendChild(grow);row.appendChild(makeFeatureButton("×",()=>{trip.items=trip.items.filter(x=>x.id!==item.id);saveCompanion();renderPlanner(true);},"secondary"));stops.appendChild(row);
  });
  page.appendChild(stops);
  if(park){const links=featurePanel("Navigate to your park","Open an external map search for this park. These links are not an official in-park navigation map.");
    const a=el("a","",`Search ${park.name} on Google Maps`);a.href="https://www.google.com/maps/search/?api=1&query="+encodeURIComponent("Walt Disney World "+park.name);a.target="_blank";a.rel="noopener";a.style.color="var(--accent)";a.style.fontWeight="700";links.appendChild(a);page.appendChild(links);}
  out.appendChild(page);
  Object.keys(drafts).forEach(id=>{const f=$(id);if(f)f.value=drafts[id];});
}

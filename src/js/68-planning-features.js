/* ---------- Magic Companion: local-first planning and engagement features ---------- */
const APP_STORAGE_KEY = "magicCompanion.local.v1";
const QUESTS = [
  {id:"four-parks",title:"Four Park Champion",desc:"Visit each of the four Walt Disney World theme parks.",tag:"Park challenge",points:100},
  {id:"hidden-mickey",title:"Hidden Mickey Hunter",desc:"Find and record three Hidden Mickeys during your visits.",tag:"Scavenger hunt",points:50},
  {id:"world-showcase",title:"World Showcase Explorer",desc:"Explore at least three different EPCOT countries.",tag:"EPCOT",points:75},
  {id:"snack-quest",title:"Snack Attack",desc:"Try five different Disney snacks and log them in your food passport.",tag:"Food quest",points:50},
  {id:"photo-four",title:"Four Park Photo Tour",desc:"Capture a favorite photo in each theme park.",tag:"Photo challenge",points:75},
  {id:"character-two",title:"Character Connection",desc:"Meet or spot two different Disney characters.",tag:"Character quest",points:40},
  {id:"resort-three",title:"Resort Hopper",desc:"Explore three different Disney resorts.",tag:"Resort challenge",points:60},
  {id:"ride-five",title:"Attraction Adventurer",desc:"Experience five different attractions and add them to a trip or journal.",tag:"Attraction quest",points:50},
  {id:"festival-three",title:"Festival Fanatic",desc:"Try three festival food or drink offerings and log them in your food passport.",tag:"Seasonal quest",points:50}
];
const COLLECTION_TYPES = ["Trading pins","Pressed pennies","Popcorn buckets","Sipper cups","Character autographs","Spirit jerseys","Park maps","Other souvenirs"];
const FESTIVALS = ["Festival of the Arts","Flower & Garden Festival","Food & Wine Festival","Festival of the Holidays","Year-round / other"];
function loadCompanionState(){
  const blank={trips:[],activeTripId:null,completedQuests:[],collections:[],foodLog:[],posts:[]};
  try{
    const raw=JSON.parse(localStorage.getItem(APP_STORAGE_KEY)||"{}");
    return {...blank,...raw,
      trips:Array.isArray(raw.trips)?raw.trips:[],
      completedQuests:Array.isArray(raw.completedQuests)?raw.completedQuests:[],
      collections:Array.isArray(raw.collections)?raw.collections:[],
      foodLog:Array.isArray(raw.foodLog)?raw.foodLog:[],
      posts:Array.isArray(raw.posts)?raw.posts:[]};
  }catch(e){return blank;}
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
function renderQuests(){
  const out=$("out");out.innerHTML="";const page=makeFeaturePage("PLAY & DISCOVER","Challenges and scavenger hunts","Turn park days into little adventures. Complete challenges, earn points and build your achievement collection.");
  const done=companion.completedQuests.length,points=QUESTS.filter(q=>companion.completedQuests.includes(q.id)).reduce((n,q)=>n+q.points,0),pct=Math.round(done/QUESTS.length*100);
  const stats=featurePanel("Your progress");const sg=el("div","feature-stat-grid");[[done,"Completed"],[points,"Points"],[QUESTS.length-done,"Remaining"]].forEach(x=>{const d=el("div","feature-stat");d.appendChild(el("b","",String(x[0])));d.appendChild(el("span","",x[1]));sg.appendChild(d);});stats.appendChild(sg);const pr=el("div","feature-progress"),fi=el("i");fi.style.width=pct+"%";pr.appendChild(fi);stats.appendChild(pr);stats.appendChild(el("p","feature-muted",`${pct}% of the starter challenge list completed. Challenges are self-reported; the app does not verify your location.`));page.appendChild(stats);
  const challenge=featurePanel("Available challenges","Tap a challenge when you finish it. You can undo completion at any time.");
  QUESTS.forEach(q=>{const complete=companion.completedQuests.includes(q.id),row=el("div","feature-item"+(complete?" completed":"")),cb=el("input");cb.type="checkbox";cb.checked=complete;cb.addEventListener("change",()=>{companion.completedQuests=complete?companion.completedQuests.filter(x=>x!==q.id):[...companion.completedQuests,q.id];saveCompanion();renderQuests();});row.appendChild(cb);const g=el("div","grow");g.appendChild(el("strong","",q.title));g.appendChild(el("small","",q.desc));const tag=el("span","feature-tag",`${q.tag} · ${q.points} points`);g.appendChild(tag);row.appendChild(g);challenge.appendChild(row);});page.appendChild(challenge);
  const badges=featurePanel("Achievement shelf","Badges unlock as you complete challenges.");const bg=el("div","feature-badges");
  const awards=[{n:"First Adventure",e:"✨",need:1,d:"Complete your first challenge"},{n:"Explorer",e:"🧭",need:3,d:"Complete three challenges"},{n:"Superfan",e:"🏰",need:5,d:"Complete five challenges"},{n:"Legend of the Parks",e:"🌟",need:9,d:"Complete all starter challenges"}];
  awards.forEach(a=>{const b=el("div","feature-badge"+(done>=a.need?"":" locked"));b.appendChild(el("div","emoji",a.e));b.appendChild(el("strong","",a.n));b.appendChild(el("small","",done>=a.need?"Unlocked":a.d));bg.appendChild(b);});badges.appendChild(bg);page.appendChild(badges);out.appendChild(page);
}
function renderCollections(){
  const out=$("out");out.innerHTML="";const page=makeFeaturePage("COLLECT & REMEMBER","My Disney collections","Keep a personal catalog of the souvenirs, pins and memories you collect on every visit.");
  const formPanel=featurePanel("Add to your collection","Entries are stored locally in this browser. Add a category, item name and where you found it.");const f=el("div","feature-form");
  f.appendChild(featureSelect("Collection type","collectType",COLLECTION_TYPES));f.appendChild(featureInput("Item name","collectName","text","","e.g. 2026 EPCOT festival pin"));f.appendChild(featureInput("Where did you get it?","collectPlace","text","","Park, resort or shop"));f.appendChild(featureInput("Date acquired","collectDate","date",dateKey(new Date())));f.appendChild(el("label","wide","Notes (optional)")).appendChild((()=>{const t=el("textarea");t.id="collectNotes";t.placeholder="Edition, character, trade notes, etc.";return t;})());
  f.appendChild(makeFeatureButton("Save collectible",()=>{const name=$("collectName").value.trim();if(!name){$("collectName").focus();return;}companion.collections.unshift({id:newId(),type:$("collectType").value,name,place:$("collectPlace").value.trim(),date:$("collectDate").value||dateKey(new Date()),notes:$("collectNotes").value.trim()});saveCompanion();renderCollections();}));formPanel.appendChild(f);page.appendChild(formPanel);
  const list=featurePanel("Collection locker");const counts=el("div","feature-stat-grid");["Trading pins","Pressed pennies","Popcorn buckets"].forEach(type=>{const d=el("div","feature-stat");d.appendChild(el("b","",String(companion.collections.filter(x=>x.type===type).length)));d.appendChild(el("span","",type));counts.appendChild(d);});list.appendChild(counts);
  const filter=el("select","feature-select");filter.setAttribute("aria-label","Filter collection");["All categories",...COLLECTION_TYPES].forEach((t,i)=>{const o=el("option","",t);o.value=i===0?"all":t;filter.appendChild(o);});list.appendChild(filter);
  const renderItems=()=>{list.querySelectorAll(".feature-list,.feature-empty").forEach(n=>n.remove());const items=companion.collections.filter(x=>filter.value==="all"||x.type===filter.value);if(!items.length){showFeatureMessage(list,"No collectibles here yet. Add your first item above.");return;}const ul=el("div","feature-list");items.forEach(x=>{const row=el("div","feature-item"),g=el("div","grow");g.appendChild(el("strong","",x.name));g.appendChild(el("small","",[x.type,x.place,x.date].filter(Boolean).join(" · ")));if(x.notes)g.appendChild(el("small","",x.notes));row.appendChild(g);row.appendChild(makeFeatureButton("Remove",()=>{companion.collections=companion.collections.filter(y=>y.id!==x.id);saveCompanion();renderCollections();},"secondary"));ul.appendChild(row);});list.appendChild(ul);};
  filter.addEventListener("change",renderItems);renderItems();page.appendChild(list);out.appendChild(page);
}
function renderFood(){
  const out=$("out");out.innerHTML="";const page=makeFeaturePage("EAT, RATE & DISCOVER","Disney food passport","Save snacks you want to try, log what you tasted and keep track of festival favorites. For current menus and walk-up information, use the Restaurants tab.");
  const formPanel=featurePanel("Add a food experience","Add a snack, drink, meal or festival booth offering to your personal passport.");const f=el("div","feature-form");
  f.appendChild(featureInput("Food or drink","foodName","text","","e.g. Festival mac and cheese"));f.appendChild(featureSelect("Status","foodStatus",[{value:"want",label:"Want to try"},{value:"tried",label:"Tried it"}]));
  f.appendChild(featureSelect("Park","foodPark",[{value:"all",label:"Not tied to one park"},...PARKS.map(p=>({value:p.id,label:p.name}))]));f.appendChild(featureSelect("Festival / experience","foodFestival",FESTIVALS));
  f.appendChild(featureSelect("Rating","foodRating",[{value:"0",label:"Not rated yet"},{value:"1",label:"★☆☆☆☆"},{value:"2",label:"★★☆☆☆"},{value:"3",label:"★★★☆☆"},{value:"4",label:"★★★★☆"},{value:"5",label:"★★★★★"}]));
  f.appendChild(featureInput("Price (optional)","foodPrice","text","","e.g. $8.50"));
  f.appendChild(makeFeatureButton("Add to food passport",()=>{const name=$("foodName").value.trim();if(!name){$("foodName").focus();return;}companion.foodLog.unshift({id:newId(),name,status:$("foodStatus").value,park:$("foodPark").value,festival:$("foodFestival").value,rating:+$("foodRating").value,price:$("foodPrice").value.trim(),date:dateKey(new Date())});saveCompanion();renderFood();}));formPanel.appendChild(f);page.appendChild(formPanel);
  const log=featurePanel("Your food passport");const tried=companion.foodLog.filter(x=>x.status==="tried").length,want=companion.foodLog.length-tried;const sg=el("div","feature-stat-grid");[[tried,"Tried"],[want,"Want to try"],[companion.foodLog.length,"Total saved"]].forEach(x=>{const d=el("div","feature-stat");d.appendChild(el("b","",String(x[0])));d.appendChild(el("span","",x[1]));sg.appendChild(d);});log.appendChild(sg);
  const filter=el("select","feature-select");filter.setAttribute("aria-label","Filter food passport");[{value:"all",label:"All saved foods"},{value:"want",label:"Want to try"},{value:"tried",label:"Tried"}].forEach(x=>{const o=el("option","",x.label);o.value=x.value;filter.appendChild(o);});log.appendChild(filter);
  const renderItems=()=>{log.querySelectorAll(".feature-list,.feature-empty").forEach(n=>n.remove());const items=companion.foodLog.filter(x=>filter.value==="all"||x.status===filter.value);if(!items.length){showFeatureMessage(log,"Your passport is empty. Add something delicious above.");return;}const ul=el("div","feature-list");items.forEach(x=>{const row=el("div","feature-item"),g=el("div","grow");g.appendChild(el("strong","",x.name));const pk=PARKS.find(p=>p.id===x.park);g.appendChild(el("small","",[x.status==="tried"?"Tried":"Want to try",pk?pk.name:"",x.festival,x.price,x.date].filter(Boolean).join(" · ")));if(x.rating)g.appendChild(el("div","food-rating","★".repeat(x.rating)+"☆".repeat(5-x.rating)));row.appendChild(g);const toggle=makeFeatureButton(x.status==="tried"?"Move to wishlist":"Mark tried",()=>{x.status=x.status==="tried"?"want":"tried";saveCompanion();renderFood();},"secondary");row.appendChild(toggle);row.appendChild(makeFeatureButton("×",()=>{companion.foodLog=companion.foodLog.filter(y=>y.id!==x.id);saveCompanion();renderFood();},"secondary"));ul.appendChild(row);});log.appendChild(ul);};
  filter.addEventListener("change",renderItems);renderItems();page.appendChild(log);out.appendChild(page);
}
function renderCommunity(){
  const out=$("out");out.innerHTML="";const page=makeFeaturePage("CONNECT WITH DISNEY FANS","Community board","A place to draft park tips, food notes, meetup ideas and collection updates.");
  const notice=el("div","local-notice","Prototype limitation: posts are saved only in this browser on this device. They are not published to other users. A real public community needs accounts, a shared backend, reporting, blocking and moderation.");page.appendChild(notice);
  const composer=featurePanel("Create a post","Try the post composer and see how your community feed could work.");const f=el("div","feature-form");f.appendChild(featureSelect("Post type","postType",["Park tip","Food review","Meetup idea","Collection update","Question"]));f.appendChild(featureSelect("Park / area","postPark",[{value:"all",label:"General Disney World"},...PARKS.map(p=>({value:p.id,label:p.name}))]));
  const msg=el("label","wide","Your post");const ta=el("textarea");ta.id="postBody";ta.placeholder="Share a tip, ask a question or tell the community about something you discovered…";msg.appendChild(ta);f.appendChild(msg);f.appendChild(makeFeatureButton("Save local post",()=>{const body=$("postBody").value.trim();if(!body){$("postBody").focus();return;}companion.posts.unshift({id:newId(),type:$("postType").value,park:$("postPark").value,body,date:new Date().toISOString()});saveCompanion();renderCommunity();}));composer.appendChild(f);page.appendChild(composer);
  const feed=featurePanel("Community preview");if(!companion.posts.length)showFeatureMessage(feed,"No posts yet. Add a post above to preview the feed.");
  companion.posts.forEach(p=>{const row=el("article","feature-item"),g=el("div","grow");g.appendChild(el("span","feature-tag",p.type));g.appendChild(el("strong","",p.body));const pk=PARKS.find(x=>x.id===p.park);g.appendChild(el("small","",[pk?pk.name:"Walt Disney World",new Date(p.date).toLocaleString()].join(" · ")));row.appendChild(g);row.appendChild(makeFeatureButton("Delete",()=>{companion.posts=companion.posts.filter(x=>x.id!==p.id);saveCompanion();renderCommunity();},"secondary"));feed.appendChild(row);});page.appendChild(feed);out.appendChild(page);
}


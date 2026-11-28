/* ---------- TouringPlans reader ratings (touringplans.com, Oct 2026) ----------
   name[/alias]|thumbs-up %|level vs similar venues|T table or Q quick|TouringPlans page|Disney page slug ("=" same as TP, blank = none) */
const nrm = s => norm((s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
const LV = { E: 4, M: 3, A: 2, V: 1, B: 0, W: -1, X: -3 };
const LVT = { E: "Exceptional", M: "Much above average", A: "Above average", V: "Average", B: "Below average", W: "Much below average", X: "Do not visit" };
const TPR = {
[PARKS[0].id]: `Columbia Harbour House|95|E|Q|columbia-harbour-house|=
Sleepy Hollow Refreshments/Sleepy Hollow|95|M|Q|sleepy-hollow-refreshments|sleepy-hollow
Main Street Bakery|95|M|Q|main-street-bakery|
Gaston's Tavern|94|M|Q|gastons-tavern|=
Liberty Tree Tavern|94|E|T|liberty-tree-tavern|=
Casey's Corner|93|M|Q|caseys-corner|=
The Friar's Nook|92|A|Q|friars-nook|=
The Diamond Horseshoe|92|B|T|diamond-horseshoe|=
Jungle Navigation Co. Ltd. Skipper Canteen/Skipper Canteen|92|M|T|skipper-canteen|jungle-skipper-canteen
Golden Oak Outpost|91|V|Q|golden-oak-outpost|=
Pecos Bill Tall Tale Inn and Cafe|89|V|Q|pecos-bill-tall-tale-inn-and-cafe|pecos-bill-cafe
The Crystal Palace|89|A|T|crystal-palace|=
Tony's Town Square Restaurant|89|V|T|tonys-town-square-restaurant|=
The Lunching Pad|88|B|Q|lunching-pad|
Cinderella's Royal Table|88|V|T|cinderellas-royal-table|=
The Plaza Restaurant|86|B|T|plaza-restaurant|=
Pinocchio Village Haus|83|W|Q|pinocchio-village-haus|=
Cosmic Ray's Starlight Cafe|82|W|Q|cosmic-rays-starlight-cafe|=
Be Our Guest Restaurant|80|W|T|be-our-guest|be-our-guest-restaurant`,
[PARKS[1].id]: `Les Halles Boulangerie-Patisserie|96|E|Q|boulangerie-patisserie-les-halles|
Tangierine Cafe: Flavors of the Medina/Tangierine Cafe|96|A|Q|tangierine-cafe|
Kringla Bakeri og Kafe|96|E|Q|kringla-bakeri-og-kafe|=
Garden Grill Restaurant|95|E|T|garden-grill-restaurant|=
Connections Cafe|95|M|Q|connections-cafe|
Sommerfest|95|M|Q|sommerfest|
Connections Eatery|94|M|Q|connections-eatery|
La Cantina de San Angel|94|M|Q|la-cantina-de-san-angel|=
Via Napoli Ristorante e Pizzeria/Via Napoli|93|M|T|via-napoli|=
Yorkshire County Fish Shop|93|A|Q|yorkshire-county-fish-shop|=
La Hacienda de San Angel|92|M|T|la-hacienda-de-san-angel|=
Teppan Edo|92|A|T|teppan-edo|=
The Odyssey|92|V|Q|odyssey|
Biergarten Restaurant|92|M|T|biergarten|biergarten-restaurant
Le Cellier Steakhouse|92|A|T|le-cellier-steakhouse|=
Shiki-Sai: Sushi Izakaya|91|V|T|shiki-sai-sushi-izakaya|
Regal Eagle Smokehouse: Craft Drafts & Barbecue/Regal Eagle Smokehouse|91|A|Q|regal-eagle-smokehouse-craft-drafts-barbecue|
Katsura Grill|91|V|Q|katsura-grill|=
La Poutinerie|91|W|Q|poutinerie|
Crepes a Emporter by La Creperie de Paris/Crepes a Emporter|90|V|Q|crepes-emporter|
Rose & Crown Dining Room|90|V|T|rose-and-crown-dining-room|=
San Angel Inn Restaurante|90|A|T|san-angel-inn|san-angel-inn-restaurante
Sunshine Seasons|90|V|Q|sunshine-seasons|=
La Creperie de Paris|89|V|T|creperie-paris|la-creperie-de-paris
Spice Road Table|89|V|T|spice-road-table|=
Chefs de France|88|V|T|les-chefs-de-france|chefs-de-france
Akershus Royal Banquet Hall|88|V|T|akershus-royal-banquet-hall|=
Lotus Blossom Cafe|86|W|Q|lotus-blossom-cafe|
Coral Reef Restaurant|85|W|T|coral-reef-restaurant|=
Tutto Italia Ristorante|85|W|T|tutto-italia-ristorante|=
Nine Dragons Restaurant|84|W|T|nine-dragons-restaurant|=
Space 220 Restaurant|83|W|T|space-220|`,
[PARKS[2].id]: `Woody's Lunch Box|95|E|Q|woodys-lunch-box|=
The Trolley Car Cafe|95|A|Q|trolley-car-cafe|
Ronto Roasters|95|E|Q|ronto-roasters|=
50's Prime Time Cafe|94|E|T|50s-prime-time-cafe|=
Docking Bay 7 Food and Cargo|93|A|Q|docking-bay-7-food-cargo|
Fairfax Fare|92|A|Q|fairfax-fare|
ABC Commissary|92|A|Q|abc-commissary|=
The Hollywood Brown Derby|92|M|T|hollywood-brown-derby|=
Hollywood & Vine|90|A|T|hollywood-and-vine|=
Rosie's All-American Cafe|89|B|Q|rosies-all-american-cafe|
Backlot Express|89|V|Q|backlot-express|=
Roundup Rodeo BBQ|88|V|T|roundup-rodeo-bbq|=
Dockside Diner/Min and Bill's Dockside Diner|86|W|Q|min-and-bills-dockside-diner|
Catalina Eddie's|85|W|Q|catalina-eddies|
Sci-Fi Dine-In Theater Restaurant|84|B|T|scifi-dine-in-theater-restaurant|sci-fi-dine-in-theater-restaurant`,
[PARKS[3].id]: `Creature Comforts|99|E|Q|creature-comforts-starbucks|
Satu'li Canteen|98|E|Q|satuli-canteen|=
Tamu Tamu Refreshments|98|E|Q|tamu-tamu|
Harambe Market|96|M|Q|harambe-market|=
Tusker House Restaurant|95|E|T|tusker-house-restaurant|=
Yak & Yeti Restaurant|95|E|T|yak-yeti-restaurant|yak-and-yeti-restaurant
Zuri's Sweet Shop|95|A|Q|zuris|
Yak & Yeti Local Food Cafes|94|A|Q|yak-yeti-local-food-cafes|
Mr. Kamal's|94|A|Q|mr-kamals|
Flame Tree Barbecue|94|M|Q|flame-tree-barbecue|=
Tiffins Restaurant|86|B|T|tiffins|tiffins-restaurant
Pizzafari|83|W|Q|pizzafari|=
Rainforest Cafe at Disney's Animal Kingdom/Rainforest Cafe|82|W|T|rainforest-cafe-animal-kingdom|rainforest-cafe`
};
const TPD = {};
Object.keys(TPR).forEach(id => { TPD[id] = TPR[id].split("\n").map(l => { const f = l.split("|"), ns = f[0].split("/"); return { name: ns[0], k: ns.map(nrm), p: +f[1], l: f[2], s: f[3], tp: f[4], d: f[5] === "=" ? f[4] : f[5] || "" }; }); });
const tpMemo = new Map();   // the ratings table is fixed, so each (park, restaurant) only needs matching once
function tpFor(pid, name) {
  const mk = pid + "|" + name;
  if (tpMemo.has(mk)) return tpMemo.get(mk);
  const n = nrm(name); let best = null, bl = 0;
  (TPD[pid] || []).forEach(t => t.k.forEach(k => { if ((n === k || n.includes(k) || (n.length > 5 && k.includes(n))) && k.length > bl) { best = t; bl = k.length; } }));
  tpMemo.set(mk, best);
  return best;
}
// Best bets: rating points + 2 per level step, minus half a point per minute of walk-up wait.
const recScore = (t, w) => (t.p - 80) + LV[t.l] * 2 - w * 0.5;
function bestFor(pid, size, s) {
  const d = data[pid]; if (!d) return null; let b = null;
  d.dining.forEach(r => {
    if (r.status !== "OPERATING") return;
    const t = tpFor(pid, r.name); if (!t || t.s !== s || LV[t.l] < 2) return;
    const w = typeof r.avail[size] === "number" ? r.avail[size] : null;
    if (s === "T" && w === null) return;
    const sc = recScore(t, w === null ? 10 : w);
    if (!b || sc > b.sc) b = { r, t, w, sc };
  });
  return b;
}
const dScore = (pid, x) => { const t = tpFor(pid, x.r.name); return t && x.w !== null && x.r.status === "OPERATING" ? recScore(t, x.w) : -999; };
function nameRow(p, r) {
  const d = el("div", "name", r.name), t = tpFor(p.id, r.name);
  if (t) d.appendChild(el("span", "rate" + (LV[t.l] >= 2 ? "" : LV[t.l] >= 0 ? " m" : " h"), t.p + "% liked"));
  return d;
}

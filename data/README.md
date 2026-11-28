# data/

Baked data that `tools/build.py` puts into the app. All files are compact JSON (one line) and are rewritten by
`tools/dining_refresh.py` (run on every Netlify deploy; see `netlify.toml`). Do not edit them by hand.

| File | Goes into the app as | What it is | Where it comes from |
|---|---|---|---|
| `menus.json` | `<script type="application/json" id="menuData">` (MENU-DATA markers in `src/index.html`); on the published site a lazy file `data/menus.<hash>.json` | Disney restaurant ID -> `[sections, periods]`: unique menu sections `[name, [[title, price, description], …]]` and meal periods `[label, [section numbers]]` | Disney's menu feed (`/dining/dinemenu/api/menu?searchTerm=<ID>`) |
| `restaurants.json` | `<script type="application/json" id="restData">` (REST-DATA markers); on the published site a lazy file `data/rest.<hash>.json` | Disney restaurant ID -> `{img, desc, tp}`: Disney photos and description, TouringPlans facts, rating, prices and menus | Disney restaurant pages + TouringPlans restaurant pages |
| `rides.json` | `const RIDES = …` (RIDE-DATA markers in `src/js/32-ride-dining-data.js`) | `{byId: ThemeParks.wiki id -> {d: description, i: photo paths, h: height requirement, p: Disney page path, c: date read}}` | Disney attraction and entertainment pages; a page is re-read only when its copy is over a week old (`--full` re-reads all) |
| `dining.json` | `const DINING = …` (DINING-DATA markers in `src/js/32-ride-dining-data.js`) | `{checked, byId: ThemeParks.wiki id -> {n, f: Disney ID, p: verified Disney page path}, byName, badTp}` | Disney's dining index matched to ThemeParks.wiki restaurants by Disney ID; TouringPlans links checked |

The single-file build (`python3 tools/build.py --single MagicCompanion.html`) carries all four inline, so it works when
opened from disk. The site build (`python3 tools/build.py --site dist`) keeps RIDES and DINING inline and moves menus
and restaurant pages into the hashed lazy files, which the app fetches only when a restaurant is opened.

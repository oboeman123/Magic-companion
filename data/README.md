# data/

Baked data that `tools/build.py` puts into the app. All files are compact JSON (one line) and are rewritten by
`tools/dining_refresh.py` (run on every Netlify deploy; see `netlify.toml`). Do not edit them by hand.

| File | Goes into the app as | What it is | Where it comes from |
|---|---|---|---|
| `menus.json` | `<script type="application/json" id="menuData">` (MENU-DATA markers in `src/index.html`); on the published site a lazy file `data/menus.<hash>.json` | Disney restaurant ID -> `[sections, periods]`: unique menu sections `[name, [[title, price, description], …]]` and meal periods `[label, [section numbers]]` | Disney's menu feed (`/dining/dinemenu/api/menu?searchTerm=<ID>`) |
| `restaurants.json` | `<script type="application/json" id="restData">` (REST-DATA markers); on the published site a lazy file `data/rest.<hash>.json` | Disney restaurant ID -> `{img, desc, tp}`: Disney photos and description, TouringPlans facts, rating, prices and menus | Disney restaurant pages + TouringPlans restaurant pages |
| `rides.json` | `const RIDES = …` (RIDE-DATA markers in `src/js/32-ride-dining-data.js`) | `{byId: ThemeParks.wiki id -> {d: description, i: photo paths, h: height requirement, p: Disney page path, c: date read}}` | Disney attraction and entertainment pages; a page is re-read only when its copy is over a week old (`--full` re-reads all) |
| `dining.json` | `const DINING = …` (DINING-DATA markers in `src/js/32-ride-dining-data.js`) | `{checked, byId: ThemeParks.wiki id -> {n, f: Disney ID, p: verified Disney page path}, byName, badTp}` | Disney's dining index matched to ThemeParks.wiki restaurants by Disney ID; TouringPlans links checked |
| `crowd_priors.json` | `const CROWD_PRIORS = …` (CROWD-PRIORS markers in `src/js/03-baked-data.js`) | MC.crowd priors: per-park base, sigma, hourly profile, effects of hours / parties / holidays / school breaks / weather, level cut points, verdict thresholds, and the backtest accuracy table shown in the app | v2 crowd research (ThemeParks.wiki daily values + hand-set priors); the nightly pipeline will recalibrate it |
| `events.json` | `const EVENTS = …` (EVENTS markers; build.py keeps only start/end/type/name/parks/effect/strength/source) | 220 sourced, dated events 2026-2027: school breaks, party nights, holidays, runDisney, sports, festivals | Our own compiled calendar, each entry with its source URL |
| `climo.json` | `const CLIMO = …` (CLIMO markers) | Orlando climatology: hourly normals, daily normals, thunder-by-hour per month | NOAA NCEI 1991-2020 normals + Iowa Environmental Mesonet ASOS 2012-2025 (MCO) |
| `ride_curves.json` | `const RIDE_CURVES = …` (RIDE-CURVES markers) | Per-ride hourly median posted waits by day type (park closing hour, plus all days), park reference index, error bands. DERIVED only: medians of at least 3 days, no per-day values | `node tools/pipeline/bake_ride_curves.mjs` from ThemeParks.wiki `/history?date=` for the last 7 completed days (raw downloads cached in the gitignored `.cache/`) |

The single-file build (`python3 tools/build.py --single MagicCompanion.html`) carries all four inline, so it works when
opened from disk. The site build (`python3 tools/build.py --site dist`) keeps RIDES and DINING inline and moves menus
and restaurant pages into the hashed lazy files, which the app fetches only when a restaurant is opened.

## Written by the nightly pipeline (tools/pipeline/nightly.mjs) — derived values only

| File | What it is |
|---|---|
| `forecast.json` | The next 70 days per park (log crowd value without weather, reasons, model/accuracy keys). Inlined as `const FORECAST`; the app uses it when it is at most 4 days old and computes the forecast itself otherwise |
| `lands.json` | Ride -> land (Queue-Times land lists matched by name to ThemeParks.wiki ids) and Queue-Times ride id -> ThemeParks.wiki id (live-wait fallback). Inlined as `const LANDS` |
| `scorecard.json` | Rolling scores of forecasts issued in advance (h = 0, 1, 7, 14, 30 days; last 30/90/365 days) against ThemeParks.wiki actuals, and ours vs Queue-Times' forecast (aggregates only) |
| `crowd_backtest.json` | The rolling-origin backtest behind the shipped crowd model (metrics only; see tools/pipeline/CROWD_MODEL.md) |
| `archive/actuals.json` | Each day's crowd value per park (mean of the attractions' in-park-hours standby means), observed level, long closures |
| `archive/issued.json` | Every forecast issued at horizons 0/1/7/14/30 days (what gets scored) |
| `archive/intraday/YYYY-MM.json` | From the 15-minute collector: hourly park-average curve, Queue-Times/ThemeParks.wiki ratio, feed health |
| `archive/rides_registry.json` | Attraction ids and names with first/last day seen (new / renamed / removed rides) |
| `notes/YYYY-MM-DD.md` | Maintainer notes (not linked from the app) |
| `pipeline_status.json` | Step-by-step result of the last nightly run |

Raw ThemeParks.wiki and Queue-Times downloads never enter this folder: they live in `.cache/` (gitignored; the
GitHub Actions cache in CI).

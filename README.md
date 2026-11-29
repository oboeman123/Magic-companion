# Magic Companion

An unofficial Walt Disney World companion web app: live ride waits, crowd index, "Should I go?" for locals,
restaurant pages with menus and photos, an in-park map, Lightning Lane prices, ride-down alerts and a trip planner.

## Layout

- `src/index.html` — the page shell. `<!--@build:css-->` and `<!--@build:js-->` mark where styles and scripts go.
- `src/css/*.css` — styles, joined in file-name order.
- `src/js/*.js` — plain browser scripts (no modules, no bundler), joined in file-name order into one `<script>`,
  so they share one global scope. `99-start.js` starts the app and must stay last.
- `src/sw.js` — lets Android show "ride is back up" notifications (published next to the page).
- `data/` — menus, restaurant pages, ride details and Disney links (see `data/README.md`).
- `tools/build.py` — assembles the app (Python standard library only):
  - `python3 tools/build.py --single MagicCompanion.html` — one self-contained file that works opened from disk.
  - `python3 tools/build.py --site dist` — the published site: `index.html`, hashed lazy data files and `sw.js`.
- `tools/dining_refresh.py` — refreshes `data/` from Disney, TouringPlans and ThemeParks.wiki.
- `tools/split_data.py` — splits an already-built single file into a site (`build.py --site` does this itself).
- `netlify.toml` — Netlify build settings (refresh the data, then build `dist/`).
- `netlify/functions/daily-menu-refresh.mjs` — starts a rebuild every morning through a build hook.

Not affiliated with or endorsed by The Walt Disney Company.

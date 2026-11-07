# Magic Companion

An unofficial Walt Disney World companion web app: live ride waits, crowd index, "Should I go?" for locals,
restaurant pages with menus and photos, an in-park map, Lightning Lane prices, and ride-down alerts.

- `index.html` — the whole app (also works on its own as a single file).
- `dining_refresh.py` — refreshes menus, restaurant and ride details from Disney, TouringPlans and ThemeParks.wiki.
- `split_data.py` — moves the big menu data into separate files for a faster published site.
- `sw.js` — lets Android show "ride is back up" notifications.
- `netlify.toml` — Netlify build settings (runs both scripts on every deploy).

Not affiliated with or endorsed by The Walt Disney Company.

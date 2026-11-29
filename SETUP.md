# Setting up Magic Companion on GitHub (and Netlify)

Once these steps are done, everything runs by itself: live waits are collected every 15 minutes, and every night the
app scores its forecasts, learns from them, makes new ones and publishes the site. You never need to run anything.

## 1. Create the repository

1. On GitHub, click **New repository**. Owner `oboeman123`, name `Magic-companion`, choose **Public**, and do NOT add a
   README, .gitignore or licence (the project already has them).
2. In this folder on your computer, run:

   ```
   git remote add origin https://github.com/oboeman123/Magic-companion.git
   git push -u origin main
   ```

## 2. Turn on GitHub Pages (the main website)

1. In the repository: **Settings > Pages**.
2. Under **Build and deployment > Source**, pick **GitHub Actions**. Nothing else to fill in.
3. Open the **Actions** tab. If GitHub asks, click **I understand my workflows, go ahead and enable them**.
4. Run the first build by hand: **Actions > deploy > Run workflow**. A few minutes later the app is at
   `https://oboeman123.github.io/Magic-companion/`.

## 3. Optional secrets (Settings > Secrets and variables > Actions > New repository secret)

| Name | What it does | Where to get it |
|---|---|---|
| `TPW_API_KEY` | Ride-by-hour predictions use 30 days of history instead of 7 | A free key from https://www.themeparks.wiki/ (sign in, then API keys) |
| `NETLIFY_BUILD_HOOK` | The nightly job also publishes to Netlify (see step 4) | Netlify: Project configuration > Build & deploy > Build hooks > Add build hook; copy the URL |

Without them everything still works.

## 4. Optional: Netlify as a second address

GitHub Pages cannot run server code, so two small extras only work on Netlify: Queue-Times live waits as a backup
when ThemeParks.wiki is down, and a cross-check of the two. To use them:

1. In Netlify: **Add new project > Import an existing project > GitHub**, pick `Magic-companion`.
2. Build command: `python3 tools/build.py --site dist`. Publish directory: `dist`. (Both are already in
   `netlify.toml`, so Netlify should fill them in.)
3. Add the build hook (step 3) so the nightly job can publish to Netlify.

Credits: the free Netlify plan has 300 credits a month and each publish costs 15. So the nightly job publishes to
Netlify **once a week** (Sundays), and the bot's daily data commits do not start Netlify builds. Your own pushes still
publish right away. On a paid plan you can make it daily: **Settings > Secrets and variables > Actions > Variables**,
add `NETLIFY_HOOK_SCHEDULE` = `daily`.

The backup collector on Netlify is **off**. Turn it on only if GitHub's 15-minute runs keep getting skipped: in
Netlify, **Project configuration > Environment variables**, add `BACKUP_COLLECTOR` = `on` (it uses a few credits).

## 5. What runs, and when

| Workflow | When | What |
|---|---|---|
| collect | every 15 minutes, about 7 AM to 1 AM Orlando time | reads live waits; stores them privately in the Actions cache |
| nightly | about 3:35 AM Orlando time | scores yesterday, learns, writes 70 days of forecasts, commits, publishes |
| nightly (Sundays) | same run | also refreshes menus and restaurant pages (~15 min) and the park maps |
| deploy | when you push app changes | rebuilds and publishes the site |

GitHub sometimes runs scheduled jobs late or skips one when it is busy; the next run catches up.

## 6. Where to read the notes

Every night the job writes `data/notes/YYYY-MM-DD.md` in the repository: what happened yesterday, how the forecasts
scored, anything unusual (rides down for hours, crowds far off the forecast, feeds not updating, new or renamed rides,
hour changes, Lightning Lane sell-outs) and ideas to improve the model. They are not linked from the app.
`data/pipeline_status.json` shows whether each step of the last run worked. A red run in the **Actions** tab means
tonight's forecast could not be made; the previous one stays online.

## 7. How to pause

* Pause everything: **Actions** tab > pick **collect** (and **nightly**) > **...** menu > **Disable workflow**.
  Turn them back on the same way.
* Stop Netlify publishing: delete the `NETLIFY_BUILD_HOOK` secret.
* GitHub turns off scheduled jobs in a public repository after 60 days without activity. The nightly job's daily
  commit and its "keep enabled" step prevent that; if it ever happens, enable the workflows again as above.

## Data terms (already handled)

* ThemeParks.wiki: free, with attribution, no resale; raw data is never published. Only derived values (forecasts,
  averages, scores) are committed.
* Queue-Times.com: used with the owner's permission. The app shows "Powered by Queue-Times.com" with a link wherever
  its data appears; calendar pages are read a few at a time each night and cached; raw downloads are never committed.
* OpenStreetMap: © OpenStreetMap contributors (ODbL); see `data/maps/README.txt`.

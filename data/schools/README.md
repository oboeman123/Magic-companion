# School-break data

Daily weighted "share of likely Disney visitors whose school is on break", built from public student calendars of the
534 US districts with 10,000+ students east of the Mississippi plus Texas (NCES CCD 2024-25; weight = enrollment x a
distance/propensity factor, Central Florida highest).

- `school_share.json` - per-day share for Florida (`fl`) and everywhere else (`oth`, with `othCov` = fraction of the
  non-Florida weight whose calendar is known that day). Read by `tools/pipeline/lib/crowd_data.mjs` (`schoolInput`) and `MC.crowd` features `schoolFL` / `schoolOth`.
- `school_breaks.json` - per-district calendars with source and `verified` (true = read from the district's own document, "aggregator" = state school-calendar aggregator; break edges approximate).
- `coverage.json` - coverage per school year and the districts still missing (largest first).
- Rebuild: `python3 tools/schools/build_school_share.py` (inputs in `tools/schools/`).

Coverage (Nov 2026): 2026-27 about 96% of the weight; 2025-26 about 55% (Florida complete, other states thin because the aggregators only publish current/future years).
Back-test (Aug 2025 - Nov 2026): no measurable change (within +-0.01 Spearman / within-1-level), so the shipped fitted model is unchanged; the nightly refit re-tests the feature as coverage grows and keeps it only if it helps. The feature should matter most for spring 2027, when districts break in different weeks.

## Weights from real visitor-origin data (Nov 2026)
District weight = enrollment x state propensity. The state propensity now comes from Orlando International's
*Top Domestic O&D Markets* report (12 months to Mar 2026; `tools/schools/mco_markets.json`): daily air passengers by origin
airport per student, pooled for NY/NJ/CT, MD/DC/VA and New England. Georgia, Alabama, South Carolina, Tennessee,
Mississippi, North Carolina and Louisiana keep the higher of the air figure and the earlier estimate, because many of
their visitors drive. NY and TX were scaled down (x0.66, x0.84) so the top-5 origin states match VISIT FLORIDA's 2025
domestic origin shares (GA 8.1%, TX 8.1%, NY 7.7%, PA 5.2%, NC 4.9%): the model's shares now sit at 1.16-1.20x of those.
Each state's 10k+ districts are scaled up to stand in for the whole state (`stateScale`). Rebuild: `python3 tools/schools/derive_weights.py <pdftotext of the PDF>` then `python3 tools/schools/build_school_share.py`.
Context: Orlando had 76.7M visitors in 2025 (70.3M domestic); about 41% of Florida visitors fly (VISIT FLORIDA).
The airport's monthly passenger seasonality (Mar highest ~5.3M, Sep lowest ~4.0M in 2025) agrees with the model's back-to-school lull.
Back-test with the new weights: unchanged (neutral), so the shipped crowd model is unchanged.

## Source of record (Nov 30 2026)
Only the owner's master sheet (`master_sheet.csv`, 2,239 districts, 2026-27 plus 99 districts for 2025-26) now feeds `school_breaks.json` and
`school_share.json`; the earlier hand-collected calendars were moved to `tools/schools/calendars_archive/` (not read).
528 of the 534 weighted districts are covered (93.6% of weight, 40 in Florida); 2025-26 (added Nov 30): 99 districts, 75 of the weighted ones (43% of weight, 19 in Florida).
Rebuild: `python3 tools/schools/ingest_master.py <csv>` then `python3 tools/schools/build_school_share.py`.

## Update (Nov 30 2026, evening)
Master sheets are now one file per school year (`master_sheet_2025_26.csv`: 656 districts, 392 weighted ones = 83% of weight incl. all 40 Florida districts;
`master_sheet_2026_27.csv`: 2,239 districts, 528 weighted = 94%). Back-test with both years: still neutral. Fitted school coefficients are small
(+0.02..+0.05 log-units for Florida share vs +0.15 for the existing spring-break tag): the last-year same-day feature and the holiday tags already carry most of the calendar effect.

## Bridge days and local one-off days (Nov 30 2026)
`school_share.json` also carries `adj` (weight share of districts in session whose previous/next weekday is a short break of <=3 weekdays: Tuesday after a Monday off,
Thursday before a Friday off, Friday before a Monday off) and `one` (share on an isolated single weekday off). `MC.crowd` reads them as `schoolAdj` / `schoolOne`.
`watch.json` lists upcoming local one-off days (3-50% of weight, not national holidays), e.g. Orange County Fri 2027-04-23.
Actual crowds (Queue-Times, z-scores within park): Tuesday after a Monday off ran about +0.56 sd above an ordinary Tuesday (n=28 park-days); Monday off itself -0.53;
Friday before a Monday off ~0. Back-test: still neutral overall (few bridge events in 15 months), so the feature is wired in and the nightly refit keeps it only if it helps.

## Pass block-outs (Nov 30 2026)
`data/blockouts.json` (written nightly by `tools/pipeline/blockouts.mjs`) archives the public feed behind blockoutdates.disney.com: Main Entrance Pass,
Employee Self-Admission, Pass en Scene and One-Day Park Hopper Guest Ticket for the four WDW parks (Dec 20 - Jan 3 at MK/AK, EPCOT Dec 8-9/13-14/22-23/31, HS Dec 28-30),
each with the date it was first seen. It is NOT the guest Annual Passholder tier list (that lives on disneyworld.disney.go.com, unreachable from CI).
Not yet used by the model: no history to test against; the nightly archive builds it.

## Annual Pass block-outs (Nov 30 2026)
`data/ap_blockouts.json` (nightly, `tools/pipeline/ap_blockouts.mjs`): per-day blocked/open for Incredi, Sorcerer, Pirate and Pixie Dust, Nov 2026 - Oct 2027
(source: ThemePark IQ's mirror of Disney's pass calendars; Disney's own site is unreachable from CI). Dates are kept once seen so history builds.
Model inputs `apBlk` (share of the 3 blockable tiers blocked), `apAll` (all three blocked: only Dec 20 - Jan 1 this year) and `apPost` (1-3 days after >=2 tiers were blocked: the unblocked surge)
are in `MC.crowd` and the pipeline's fit, with no effect until the fit has blocked days to learn from (first real data: Dec 2026 - spring 2027). The app itself does not pass them yet.

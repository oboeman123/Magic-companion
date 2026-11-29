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

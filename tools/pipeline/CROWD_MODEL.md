# Crowd model and the self-learning pipeline

## The scale

`MC.crowd` (src/js/05-crowd-model.js) forecasts a park-day's **crowd value**: the mean, over the park's attractions,
of ThemeParks.wiki `inParkHours.standby.mean` (minutes). The **level 1-10** is that value's decile within the park's
own year (`priors.levels[park].cuts` for forecasts, `obsCuts` for observed days), so 1 is a very quiet day *for that
park* and 10 one of its busiest. Over a year, forecast levels are spread evenly over 1-10 by construction.

## Queue-Times history -> our scale (used with the owner's permission)

Queue-Times publishes a daily crowd % per park (back to 2014) and a ~70-day forecast. The % ranks each day against
every day since 2014, so it drifts (Magic Kingdom's yearly mean fell from 70 in 2022 to 31 in 2026). We use only its
order, re-ranked per park against the **trailing 365 days** (past only, so training rows never see the future):

    r = (days below + half the ties + 0.5) / (window + 1)      percentile over the last year
    z = PhiInv(r)
    level = ceil(10 r)
    value = levels[park].median * exp(parks[park].sigma * z)    our minutes scale

`median`/`sigma` are re-estimated nightly from ThemeParks.wiki day values on the same days (`priors.scale`, shrunk,
applied to `obsCuts` nightly and to the model at the monthly refit).

## Features

Schedule (hours vs typical, party nights, Extended Evening, After Hours), weekday, Lightning Lane Multi Pass price vs
its +-10-day median (only within 22 days), rule-based holiday/season tags, sourced school breaks, weather (added in the
browser), and the history features from Queue-Times:

* `ly`  z of the holiday-aligned "same day last year" (`MC.crowd.lyDate`: moving holidays keep their offset from
  Thanksgiving / Easter / MLK / Presidents' Day / Memorial Day / Labor Day / Florida spring break; Dec 18-Jan 4 and
  July 1-7 keep the calendar date; other days keep the weekday, 364 days back)
* `lyw` mean z of last year's same-weekday days within +-2 weeks with the same party status
* `ly2w` the same, two years back

Fit: prior-centred ridge regression on log value (`MC.crowd.fit`, lambda 12, 365-day half-life), all history.

## Backtest (tools/pipeline/fit_crowd.mjs; report in data/crowd_backtest.json)

Rolling origin: every target day 2025-08-01..2026-11-27, horizons 1/7/30 days, refit every 14 days on rows strictly
before the origin, cut points from the model's own forecasts over the 365 days before the refit, LL prices only
within 22 days. Truth: Queue-Times actuals re-ranked as above. ~1,940 park-days per horizon.

| model (h = 1 / 7 / 30 days) | Spearman | within 1 level | band (1-3/4-7/8-10) |
|---|---|---|---|
| prior only (shipped before) | 0.56 / 0.56 / 0.52 | 46% / 46% / 45% | 52% / 52% / 49% |
| fitted, no history features | 0.64 / 0.64 / 0.62 | 52% / 52% / 50% | 57% / 58% / 56% |
| **fitted + history (shipped)** | **0.71 / 0.71 / 0.70** | **56% / 55% / 55%** | **60% / 60% / 60%** |
| shipped model without its history inputs (browser fallback) | 0.64 / 0.64 / 0.62 | 53% / 53% / 51% | 56% / 57% / 56% |
| same weeks last year alone | 0.53 | 47% | 52% |

Queue-Times' own forecast cannot be backtested: its pages only show actuals for past days. From the first nightly run
the pipeline snapshots its forecasts and scores them next to ours (`data/scorecard.json`, `vsQueueTimes`); the blend
weight (`priors.qtBlend`) stays 0 until at least 40 matched park-days show that blending helps.

### Early December check

The old prior-only model put most early-December days at level 1-2 in every park. Queue-Times history (2023-2025,
re-ranked) says that is right only for Magic Kingdom **party nights** (MK early December is bimodal: party days 1-2,
other days 8-10); EPCOT runs mid-to-high (levels 4-8, festival season), Hollywood Studios and Animal Kingdom mixed. The
old cut points were also clumped (e.g. EPCOT never landed on level 4 or 7 over a year); the fitted cuts spread a
year's forecasts evenly (35-39 days per level per park).

## Nightly loop (tools/pipeline/nightly.mjs)

issue forecasts (archive horizons 0/1/7/14/30) -> next night: ThemeParks.wiki actuals -> scorecard -> per park x
day-type bias calibration (shrunk, learned on pre-calibration values) -> Queue-Times blend weight -> accuracy table
from the scorecard once it holds 120+ park-days per horizon -> monthly refit (ships only if the backtest beats the
current prior on Spearman and within-one-level at every horizon).

# MCO airport screening volume (tsa_mco.json)

People screened per day at Orlando International (MCO) checkpoints, 2018 to 2026-11-14, from the TSA FOIA weekly throughput releases as cleaned by
github.com/kw468/tsa-throughput (public data; not affiliated with TSA). Releases arrive about 3 weeks late, so it cannot describe the last 3 weeks.

Findings (2026-12-08):
- Park crowd level (weekday pattern removed) correlates ~0.37-0.42 with MCO screenings 2-5 days LATER (people leave a few days after the park day).
- As a model input (`inputs.tsa`, z of the volume on the aligned weekday of past years +3 days; `tsaInput` in tools/pipeline/lib/crowd_data.mjs)
  the backtest was neutral (Spearman 0.70 both ways, mean miss 1.66 -> 1.68 levels), so it is OFF by default. Retest: `USE_TSA=1 node tools/pipeline/fit_crowd.mjs`.
- Best use if needed later: an independent check on the crowd "truth" and holiday timing, or a nowcast if a timelier daily MCO source appears.

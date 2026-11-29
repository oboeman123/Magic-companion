#!/usr/bin/env python3
"""Empirical Disney-visit propensity per state from Orlando International's Top Domestic O&D Markets (12 months to
Mar 2026, public GOAA report). Air passengers per student by origin state -> new state factors.
Usage: derive_weights.py MKTS_TXT   (text from `pdftotext -layout Top_Domestic_Markets_*.pdf`)
Writes tools/schools/mco_markets.json and tools/schools/state_factors_empirical.json."""
import re, sys, json, os, collections
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
rows = []
for ln in open(sys.argv[1]):
    m = re.match(r'\s*(\d+)\s+(?:\(?\d+\)?|-)\s+([A-Z]{3})\s+(.+?),\s*([A-Z]{2})\s+([\d,]+)\s+([\d,]+)\s', ln)
    if m: rows.append({'rank': int(m[1]), 'iata': m[2], 'market': m[3].strip(), 'state': m[4], 'miles': int(m[5].replace(',', '')), 'daily': int(m[6].replace(',', ''))})
print(len(rows), 'markets parsed;', sum(r['daily'] for r in rows), 'daily O&D passengers')
json.dump({'source': 'GOAA Orlando International - Top Domestic O&D Markets, 12 months ended March 2026', 'markets': rows}, open(os.path.join(ROOT, 'tools/schools/mco_markets.json'), 'w'), indent=0)
D = json.load(open(os.path.join(ROOT, 'tools/schools/districts.json')))
old = json.load(open(os.path.join(ROOT, 'tools/schools/state_factors.json')))['stateFactor']
# total public K-12 enrollment per state (thousands, rounded NCES CCD figures) - the districts list only holds the 10k+ districts
TOTAL_K = {'TX': 5500, 'NY': 2400, 'PA': 1700, 'OH': 1600, 'IL': 1800, 'MI': 1400, 'NJ': 1300, 'MA': 900, 'CT': 500, 'RI': 140, 'NH': 165, 'VT': 82, 'ME': 165,
           'MN': 880, 'WI': 830, 'IN': 1000, 'GA': 1750, 'NC': 1500, 'VA': 1250, 'MD': 890, 'DC': 95, 'TN': 980, 'SC': 780, 'AL': 730, 'KY': 650, 'LA': 690, 'MS': 440, 'WV': 250, 'DE': 140, 'FL': 2900}
enr = collections.Counter({s: v * 1000 for s, v in TOTAL_K.items()})
pax = collections.Counter()
for r in rows: pax[r['state']] += r['daily']
GROUPS = [('NY', 'NJ', 'CT'), ('MD', 'DC', 'VA'), ('MA', 'RI', 'NH', 'VT', 'ME')]
def grp(s):
    for g in GROUPS:
        if s in g: return g
    return (s,)
rate = {}
for s in enr:
    if s == 'FL': continue
    g = grp(s); rate[s] = sum(pax[x] for x in g) / max(1, sum(enr[x] for x in g))
# scale so the enrollment-weighted mean factor equals the old table's mean (keeps weights comparable)
tot = sum(enr[s] for s in rate)
k = sum(old[s] * enr[s] for s in rate) / sum(rate[s] * enr[s] for s in rate)
air = {s: round(rate[s] * k, 2) for s in rate}
DRIVE = {'GA', 'AL', 'SC', 'NC', 'TN', 'MS', 'LA'}   # a large share of these visitors drive; air counts understate them
new = {s: (max(air[s], old[s]) if s in DRIVE else air[s]) for s in air}
# calibrate to VISIT FLORIDA 2025 top-5 origin shares where the air-only figure overshoots (NY: MCO's NYC-area airports also serve NJ/CT riders; TX: far-away large state)
CAL = {'NY': 0.66, 'TX': 0.84}
for st, f in CAL.items(): new[st] = round(new[st] * f, 2)
print('state  old  air  new   pax/day  students(k)')
for s in sorted(new, key=lambda s: -new[s]): print(f'{s:3} {old[s]:5.2f} {air[s]:5.2f} {new[s]:5.2f} {pax[s]:7d} {enr[s]/1000:8.0f}')
json.dump({'stateFactor': new, 'airOnly': air, 'note': 'air passengers per student scaled to the old mean; drive-market states keep max(air, old)'}, open(os.path.join(ROOT, 'tools/schools/state_factors_empirical.json'), 'w'), indent=1)

# ---- apply to districts: weight = factor x enrollment, scaled so the covered (10k+) districts stand in for the whole state ----
cov = collections.Counter()
for d in D: cov[d['state']] += d['enrollment']
for d in D:
    if d['state'] == 'FL': continue
    d.setdefault('stateFactorOld', d['stateFactor'])
    d['stateFactor'] = new[d['state']]
    d['stateScale'] = round(min(4.0, TOTAL_K[d['state']] * 1000 / cov[d['state']]), 3)
    d['weight'] = round(d['enrollment'] * d['stateFactor'] * d['stateScale'])
D.sort(key=lambda d: -d['weight']); tot = sum(d['weight'] for d in D); c = 0
for i, d in enumerate(D): c += d['weight']; d['weight_rank'] = i + 1; d['cum_weight_share'] = round(c / tot, 4)
json.dump(D, open(os.path.join(ROOT, 'tools/schools/districts.json'), 'w'), indent=0)
ws = collections.Counter()
for d in D:
    if d['state'] != 'FL': ws[d['state']] += d['weight']
t = sum(ws.values()); vf = {'GA': 8.1, 'TX': 8.1, 'NY': 7.7, 'PA': 5.2, 'NC': 4.9}  # VISIT FLORIDA 2025 origin shares of domestic Florida visitors
print('check vs VISIT FLORIDA top-5 origin states (non-FL weight share / VF share):')
for s in vf: print(' ', s, f'{100*ws[s]/t:.1f}% vs {vf[s]}%  ratio {100*ws[s]/t/vf[s]:.2f}')

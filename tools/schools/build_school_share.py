#!/usr/bin/env python3
"""Merge per-district school calendars into data/schools/school_breaks.json and the daily weighted 'share of likely
visitors on break' table data/schools/school_share.json that the crowd model reads.

Inputs : tools/schools/districts.json (NCES CCD enrollment x Disney propensity weight) and calendar files
         tools/schools/calendars/*.json  {leaid: {name, state, years: {"2025-26": {first,last,off:[{start,end,type,label}],source,verified}}}}
Outputs: data/schools/school_breaks.json, data/schools/school_share.json, data/schools/coverage.json
A district is "in recess" on a day when the day is outside [first,last], or inside an off span. A Saturday/Sunday counts
as recess only when the adjoining Friday or Monday is (so ordinary school-year weekends are not breaks).
Share = sum(weight of districts in recess) / sum(weight of districts whose calendar for that school year is known),
reported separately for Florida (all years nearly complete) and the rest (coverage shown so the model can ignore thin days).
"""
import json, glob, os, datetime as dt, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
D = {d['leaid']: d for d in json.load(open(os.path.join(ROOT, 'tools/schools/districts.json')))}
cal, conflicts = {}, []
STRICT = ('spring', 'thanksgiving', 'winter')   # existing dates for these win; other sources only add the extra breaks (fall, midwinter, holidays)
def usable(r): return r and not r.get('missing') and r.get('first') and r.get('last')
def merge_year(lid, y, old, new):
    if not usable(new): return old if old is not None else new
    if not usable(old): return new
    if new.get('verified') is True and old.get('verified') is not True: return new   # an official read beats an aggregator, whatever the file order
    if old.get('verified') is True: return old        # read from the district's own document: never overridden
    m = json.loads(json.dumps(old)); have = {(o['start'], o['end']) for o in m['off']}
    for o in new['off']:
        if o['type'] in STRICT:
            if any(p['type'] == o['type'] for p in m['off']):
                p = next(p for p in m['off'] if p['type'] == o['type'])
                if abs((dt.date.fromisoformat(p['start']) - dt.date.fromisoformat(o['start'])).days) > 3: conflicts.append({'leaid': lid, 'year': y, 'type': o['type'], 'a': [p['start'], p['end']], 'b': [o['start'], o['end']]})
                continue
        elif (o['start'], o['end']) in have: continue
        elif any(p['start'] <= o['end'] and o['start'] <= p['end'] for p in m['off']): continue   # overlaps a break we already have
        m['off'].append(o)
    m['off'].sort(key=lambda o: o['start']); m['sources'] = [old.get('source'), new.get('source')]
    return m
for f in sorted(glob.glob(os.path.join(ROOT, 'tools/schools/calendars/*.json'))):
    for lid, v in json.load(open(f)).items():
        if lid not in cal: cal[lid] = v; continue
        for y, r in (v.get('years') or {}).items():
            cal[lid].setdefault('years', {})[y] = merge_year(lid, y, cal[lid]['years'].get(y), r)
d0, d1 = dt.date(2025, 7, 1), dt.date(2027, 8, 31)
days = [d0 + dt.timedelta(n) for n in range((d1 - d0).days + 1)]
iso = lambda d: d.isoformat()
def sy(d):  # school year label a date belongs to (Jul 1 - Jun 30)
    y = d.year if d.month >= 7 else d.year - 1
    return f"{y}-{str(y + 1)[2:]}"
tot_w = sum(x['weight'] for x in D.values())
out, rec = {}, {}
for lid, v in cal.items():
    if lid not in D: continue
    ys = {}
    for y, r in (v.get('years') or {}).items():
        if r.get('missing') or not r.get('first') or not r.get('last'): continue
        ys[y] = r
    if ys: out[lid] = {'name': D[lid]['name'], 'state': D[lid]['state'], 'weight': D[lid]['weight'], 'years': ys}
# recess flags per district per day
for lid, v in out.items():
    flag = {}
    for y, r in v['years'].items():
        off = set()
        for o in r.get('off', []):
            a, b = dt.date.fromisoformat(o['start']), dt.date.fromisoformat(o['end'])
            for n in range((b - a).days + 1): off.add(a + dt.timedelta(n))
        first, last = dt.date.fromisoformat(r['first']), dt.date.fromisoformat(r['last'])
        y0 = int(y[:4])
        for d in days:
            if sy(d) != y: continue
            flag[d] = (d < first or d > last or d in off)
    # weekends: recess only if Fri/Mon recess (or in summer)
    for d in list(flag):
        if d.weekday() >= 5:
            fri = d - dt.timedelta(d.weekday() - 4); mon = d + dt.timedelta(7 - d.weekday())
            if d < dt.date.fromisoformat(next(r['first'] for y, r in v['years'].items() if sy(d) == y)) or d > dt.date.fromisoformat(next(r['last'] for y, r in v['years'].items() if sy(d) == y)): flag[d] = True
            else: flag[d] = bool(flag.get(fri, False) and flag.get(mon, False)) or (flag.get(fri, False) and d.weekday() == 5) or (flag.get(mon, False) and d.weekday() == 6)
    rec[lid] = flag
share = {'from': iso(d0), 'days': len(days), 'fl': [], 'oth': [], 'othCov': [], 'all': []}
for d in days:
    n = {k: [0.0, 0.0] for k in ('fl', 'oth')}
    for lid, flag in rec.items():
        if d not in flag: continue
        k = 'fl' if out[lid]['state'] == 'FL' else 'oth'
        n[k][1] += out[lid]['weight']
        if flag[d]: n[k][0] += out[lid]['weight']
    oth_w = sum(x['weight'] for x in D.values() if x['state'] != 'FL')
    share['fl'].append(round(n['fl'][0] / n['fl'][1], 3) if n['fl'][1] else None)
    share['oth'].append(round(n['oth'][0] / n['oth'][1], 3) if n['oth'][1] else None)
    share['othCov'].append(round(n['oth'][1] / oth_w, 3))
    a_w = n['fl'][1] + n['oth'][1]
    share['all'].append(round((n['fl'][0] + n['oth'][0]) / a_w, 3) if a_w else None)
os.makedirs(os.path.join(ROOT, 'data/schools'), exist_ok=True)
json.dump(share, open(os.path.join(ROOT, 'data/schools/school_share.json'), 'w'), separators=(',', ':'))
slim = {lid: v for lid, v in out.items()}
json.dump({'generated': dt.date.today().isoformat(), 'note': 'Student calendars from district sites and state aggregator sites (verified: true = read from the official document; "aggregator" = from a state school-calendar aggregator, break edges approximate). Weight = NCES CCD enrollment x Disney-visit propensity.', 'districts': slim}, open(os.path.join(ROOT, 'data/schools/school_breaks.json'), 'w'), separators=(',', ':'))
cov = {'districts': len(D), 'withAnyCalendar': len(out), 'byYear': {}}
for y in ('2025-26', '2026-27'):
    ds = [l for l, v in out.items() if y in v['years']]
    ver = [l for l in ds if out[l]['years'][y].get('verified') is True]
    cov['byYear'][y] = {'districts': len(ds), 'verified': len(ver), 'weightShare': round(sum(D[l]['weight'] for l in ds) / tot_w, 3), 'flDistricts': sum(1 for l in ds if out[l]['state'] == 'FL')}
cov['missing'] = sorted([{'leaid': l, 'name': x['name'], 'state': x['state'], 'rank': x['weight_rank'], 'years': sorted(out[l]['years']) if l in out else []} for l, x in D.items() if l not in out or len(out[l]['years']) < 2], key=lambda r: r['rank'])[:300]
cov['conflicts'] = conflicts[:200]; cov['conflictCount'] = len(conflicts)
json.dump(cov, open(os.path.join(ROOT, 'data/schools/coverage.json'), 'w'), indent=1)
print(json.dumps(cov['byYear']), len(out), 'districts with calendars')

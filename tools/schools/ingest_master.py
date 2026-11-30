#!/usr/bin/env python3
"""Convert the owner's master sheet (one row per break: Leaid,district,state,school_year,first_day,last_day,break_type,
break_start,break_end,label,source_url,date_checked) into tools/schools/calendars/MASTER.json (same schema as the other
calendar files, verified:"aggregator" because the sheet is built from published calendar pages)."""
import csv, json, sys, os, collections
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
rows = [r for f in sys.argv[1:] for r in csv.DictReader(open(f, newline='', encoding='utf-8-sig'))]   # any number of sheets (one per school year)
by = collections.defaultdict(list)
for r in rows: by[(r['Leaid'].strip().zfill(7), r['school_year'].strip())].append(r)
out = {}
for (lid, y), rs in by.items():
    mc = lambda k: (collections.Counter(r[k] for r in rs if r[k].strip()).most_common(1) or [(None, 0)])[0][0]
    ent = out.setdefault(lid, {'name': rs[0]['district'], 'state': rs[0]['state'], 'years': {}})
    first, last = mc('first_day'), mc('last_day')
    if not first or not last: ent['years'][y] = {'missing': True, 'tried': [rs[0]['source_url']]}; continue
    off, seen = [], set()
    for r in rs:
        k = (r['break_start'], r['break_end'], r['break_type'])
        if k in seen: continue
        seen.add(k); off.append({'start': r['break_start'], 'end': r['break_end'], 'type': r['break_type'], 'label': r['label']})
    off.sort(key=lambda o: o['start'])
    src = collections.Counter(r['source_url'] for r in rs).most_common(1)[0][0]
    ent['years'][y] = {'first': first, 'last': last, 'off': off, 'source': src, 'verified': 'aggregator'}
json.dump(out, open(os.path.join(ROOT, 'tools/schools/calendars/MASTER.json'), 'w'), separators=(',', ':'))
print(len(out), 'districts', sum(len(v['years']) for v in out.values()), 'district-years')

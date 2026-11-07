#!/usr/bin/env python3
"""Publish Magic Companion with its big data in separate files.

MagicCompanion.html / index.html carries about 1.5 MB of menus and restaurant-page content inline, so it works as one file.
For the website, this moves that data into two files next to the page. Phones then download about 70 KB (compressed)
to start instead of about 370 KB, and fetch the menus only when someone opens a restaurant.
The file names include a hash of their contents, so they can be cached for a year and a new menu refresh is never stale.

Usage:  python3 split_data.py index.html dist
Writes: dist/index.html, dist/data/menus.<hash>.json, dist/data/rest.<hash>.json (and dist/sw.js if sw.js sits next to the page)
"""
import hashlib, os, re, shutil, sys

src_path, out_dir = (sys.argv[1:3] + ["index.html", "dist"][len(sys.argv[1:3]):])[:2]
page = open(src_path, encoding="utf-8").read()
os.makedirs(os.path.join(out_dir, "data"), exist_ok=True)

for block_id, name in (("menuData", "menus"), ("restData", "rest")):
    m = re.search(r'<script type="application/json" id="' + block_id + r'"[^>]*>(.*?)</script>', page, re.S)
    if not m:
        sys.exit(f"{block_id} block not found in {src_path}")
    body = m.group(1).replace("<\\/", "</")          # undo the HTML-safe escaping; plain JSON again
    digest = hashlib.sha256(body.encode("utf-8")).hexdigest()[:10]
    rel = f"data/{name}.{digest}.json"
    with open(os.path.join(out_dir, rel), "w", encoding="utf-8") as f:
        f.write(body)
    tag = f'<script type="application/json" id="{block_id}" data-src="{rel}"></script>'
    page = page[:m.start()] + tag + page[m.end():]
    print(f"  {rel}: {len(body) / 1024:.0f} KB")

with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
    f.write(page)
# the notification helper ("ride is back up" alerts on Android) is published next to the page when it's there
sw = os.path.join(os.path.dirname(os.path.abspath(src_path)), "sw.js")
if os.path.exists(sw):
    shutil.copy(sw, os.path.join(out_dir, "sw.js"))
    print("  sw.js copied")
print(f"  index.html: {len(page) / 1024:.0f} KB")

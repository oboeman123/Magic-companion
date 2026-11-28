#!/usr/bin/env python3
"""Publish an already-built single-file Magic Companion page with its big data in separate files.

The normal way to publish is now  python3 tools/build.py --site dist  (it builds from src/ and data/ and splits in one go).
This wrapper keeps the old step for a page you already have as one file (for example a saved MagicCompanion.html).

The single file carries about 1.5 MB of menus and restaurant-page content inline, so it works on its own.
For a website, this moves that data into two files next to the page. Phones then download about 70 KB (compressed)
to start instead of about 370 KB, and fetch the menus only when someone opens a restaurant.
The file names include a hash of their contents, so they can be cached for a year and a new menu refresh is never stale.

Usage:  python3 tools/split_data.py MagicCompanion.html dist
Writes: dist/index.html, dist/data/menus.<hash>.json, dist/data/rest.<hash>.json (and dist/sw.js if sw.js sits next to
the page, otherwise src/sw.js from this repository)
"""
import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build  # noqa: E402

src_path, out_dir = (sys.argv[1:3] + ["MagicCompanion.html", "dist"][len(sys.argv[1:3]):])[:2]
with open(src_path, encoding="utf-8") as f:
    page = f.read()
sw = os.path.join(os.path.dirname(os.path.abspath(src_path)), "sw.js")
if not os.path.exists(sw):
    sw = os.path.join(build.ROOT, "src", "sw.js")
build.split_page(page, out_dir, sw)

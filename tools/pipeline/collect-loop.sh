#!/usr/bin/env bash
# Take collector snapshots every 15 minutes for about $1 minutes (default 60), skipping the hours the parks are closed
# (07:00-10:59 UTC). GitHub drops many scheduled runs, so one run covers a long stretch instead of a single sample.
# Usage: collect-loop.sh [minutes]
set -u
MIN="${1:-60}"; END=$(( $(date +%s) + MIN * 60 ))
while :; do
  H=$(date -u +%H); H=$((10#$H))
  if [ "$H" -lt 7 ] || [ "$H" -ge 11 ]; then
    for attempt in 1 2; do node tools/pipeline/collect.mjs && break; echo "collect failed (attempt $attempt), retrying in 20 s"; sleep 20; done
  else echo "parks closed (UTC hour $H); not sampling"; fi
  NOW=$(date +%s); NEXT=$(( (NOW / 900 + 1) * 900 ))
  [ "$NEXT" -gt "$END" ] && break
  sleep $(( NEXT - NOW ))
done
exit 0

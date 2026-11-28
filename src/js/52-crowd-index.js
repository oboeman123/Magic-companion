/* ---------- crowd index ----------
   0-100 for each park from three signals (each 0 = empty, 100 = packed):
   Rides 50%: average standby wait of open rides (40%) blended with the average for the 10 most popular open rides (60%)
   Lightning Lane 30%: how much of the rest of the day is already booked (live), blended with Disney's own demand
     pricing for the day (see "Lightning Lane demand" below)
   Dining 20%: how long walk-up waits are for a party of 2 at restaurants that post them; no table counts as 100
   A signal with no data right now is left out and the others share its weight. */


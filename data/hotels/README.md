# Resort room prices (optional crowd signal)

Save a CSV named `rates.csv` here (same columns as `rates_template.csv`). Once a week, look up the SAME room (for example Pop Century, standard view, 2 adults)
for each of the next ~60 nights and record the nightly price, or `available = no` if it is sold out. Keep the look-up date in `seen_on`.
The pipeline turns each look-up into "this night vs nearby nights" (a sold-out night counts as +0.35) and the crowd model gets it as `hotelRel`. It only affects
forecasts once the nightly fit has enough nights to learn a weight, so a few weeks of weekly look-ups are needed before it can be tested.
Use one room type and one resort throughout, so prices compare like with like. Only look-ups made 1-60 days before the stay are used.

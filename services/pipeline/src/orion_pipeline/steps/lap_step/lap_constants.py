"""Physical constants for lap detection. Tunable values are `lap_*` in Settings."""

# Mean Earth radius, used to turn latitude/longitude angles into meters. Defined
# with the ideal lap (orion_core), which converts the same way.
from orion_core.laps.ideal_lap import EARTH_RADIUS_M as EARTH_RADIUS_M

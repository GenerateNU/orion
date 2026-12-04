"""Helpers for the lap progress step (see docs/lap_progress.md).

Building the ideal lap is shared with the backend (orion_core/laps/ideal_lap.py,
re-exported here); measuring every point along it is this step's alone.

Positions are numpy arrays of local x/y meters (see `to_local_xy`), in time order.
"""

import numpy as np
import pandas as pd
from scipy.spatial import cKDTree

from orion_core.laps.ideal_lap import SPACING_M as SPACING_M
from orion_core.laps.ideal_lap import FloatArray as FloatArray
from orion_core.laps.ideal_lap import IdealLap as IdealLap
from orion_core.laps.ideal_lap import IntArray as IntArray
from orion_core.laps.ideal_lap import assign_lap_ids as assign_lap_ids
from orion_core.laps.ideal_lap import build_ideal_lap as build_ideal_lap
from orion_core.laps.ideal_lap import find_medoid as find_medoid
from orion_core.laps.ideal_lap import headings
from orion_core.laps.ideal_lap import mean_distance as mean_distance
from orion_core.laps.ideal_lap import middle_laps as middle_laps
from orion_core.laps.ideal_lap import resample as resample
from orion_core.laps.ideal_lap import smooth_loop as smooth_loop

# When matching, each unit of heading counts as this many meters, so the far side of
# a hairpin (driven the other way) never looks nearest.
HEADING_WEIGHT_M = 10.0
# A match further ahead of the lap's progress than the car could drive since then,
# at this speed (m/s) plus this much slack (m), is a bad match and doesn't count.
MAX_SPEED_MPS = 40.0
JUMP_MARGIN_M = 10.0


def distance_along(ideal: IdealLap, x: FloatArray, y: FloatArray) -> FloatArray:
    """Meters along the ideal lap to each point.

    Each point is matched to its nearest ideal lap point, where heading counts too
    (see `HEADING_WEIGHT_M`), then placed along the ideal lap's direction there, so
    the distance changes smoothly instead of in `SPACING_M` steps.
    """
    hx, hy = headings(x, y)
    tx, ty = loop_directions(ideal)
    w = HEADING_WEIGHT_M
    tree = cKDTree(np.column_stack([ideal.x, ideal.y, w * tx, w * ty]))
    _, nearest = tree.query(np.column_stack([x, y, w * hx, w * hy]))
    i = np.asarray(nearest, dtype=np.int64)
    ahead = (x - ideal.x[i]) * tx[i] + (y - ideal.y[i]) * ty[i]
    along: FloatArray = (ideal.s[i] + ahead) % ideal.length_m
    return along


def loop_directions(path: IdealLap) -> tuple[FloatArray, FloatArray]:
    """Unit direction of `path` at each point, from its neighbors around the loop."""
    dx = np.roll(path.x, -1) - np.roll(path.x, 1)
    dy = np.roll(path.y, -1) - np.roll(path.y, 1)
    length = np.hypot(dx, dy)
    return dx / length, dy / length


def lap_percents(
    s: FloatArray, times: pd.Series, lap_ids: IntArray, length_m: float
) -> FloatArray:
    """Turn meters along the ideal lap into 0-100% of each lap.

    Within a lap the percentage never goes back: each point is compared to the
    lap's progress so far, and only moves it forward. A match further ahead than
    the car could have driven since then (`MAX_SPEED_MPS`, `JUMP_MARGIN_M`) is a bad
    match, so that point keeps the previous percentage.
    """
    time_s = (times - times.iloc[0]).dt.total_seconds().to_numpy()
    progress = np.empty(len(s))
    progress_m = progress_time = 0.0
    for i in range(len(s)):
        if i == 0 or lap_ids[i] != lap_ids[i - 1]:
            # A lap starts at the line, so a point more than half a lap "ahead" is
            # really just before the line.
            progress_m = s[i] - length_m if s[i] > length_m / 2 else s[i]
            progress_time = time_s[i]
        else:
            ahead = wrap_around_lap(s[i] - progress_m, length_m)
            reachable = MAX_SPEED_MPS * (time_s[i] - progress_time) + JUMP_MARGIN_M
            if 0 < ahead <= reachable:
                progress_m, progress_time = progress_m + ahead, time_s[i]
        progress[i] = progress_m
    return np.clip(100.0 * progress / length_m, 0.0, 100.0)


def wrap_around_lap(d: float, length_m: float) -> float:
    """`d` meters wrapped around a lap of `length_m`, into [-length_m / 2, length_m / 2)."""
    return (d + length_m / 2) % length_m - length_m / 2

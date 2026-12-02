"""The ideal lap: the ruler every lap percentage is measured along (see
docs/lap_progress.md). Shared so the pipeline's lap progress step and the
backend's track map build the same one from the same positions.

Positions are numpy arrays of local x/y meters (see `geometry.to_local_xy`), in
time order.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
import pandas as pd
from numpy.typing import NDArray
from scipy.interpolate import splev, splprep
from scipy.spatial import cKDTree

from orion_core.geometry import distance_driven

FloatArray = NDArray[np.float64]
IntArray = NDArray[np.int64]

# Distance between the points of the ideal lap, in meters.
SPACING_M = 1.0
# How far, as an RMS, smoothing may move the ideal lap off the medoid lap's points
# to iron out GPS jitter, in meters.
SMOOTHING_M = 0.25
# A lap longer than this times the median lap can't be the ideal lap: it's two laps
# merged by a missed crossing.
MAX_LAP_LENGTH_RATIO = 1.5


@dataclass(frozen=True)
class IdealLap:
    """A closed path around the track, with evenly spaced points from the line.

    `s[i]` is how far along the path point i is, from 0 at the start/finish line.
    After its last point the path returns to the first, closing the loop at
    `length_m`.
    """

    x: FloatArray
    y: FloatArray
    s: FloatArray
    length_m: float


def assign_lap_ids(times: pd.Series, laps: pd.DataFrame) -> IntArray:
    """The `lap_id` of the lap each time falls in.

    A lap covers [start_time, end_time), and the last lap also covers its end.
    """
    starts = laps["start_time"].to_numpy()
    index = np.searchsorted(starts, times.to_numpy(), side="right") - 1
    lap_ids = laps["lap_id"].to_numpy(dtype=np.int64)
    return lap_ids[np.clip(index, 0, len(lap_ids) - 1)]


def build_ideal_lap(x: FloatArray, y: FloatArray, lap_ids: IntArray) -> IdealLap | None:
    """The lap every point is measured along: the most typical of the run's middle
    laps, lightly smoothed. None if the run has no middle lap (fewer than 3 laps)."""
    laps = middle_laps(x, y, lap_ids)
    if not laps:
        return None
    return smooth_loop(laps[find_medoid(laps)])


def middle_laps(x: FloatArray, y: FloatArray, lap_ids: IntArray) -> list[IdealLap]:
    """Every lap but the first (it starts in the pits) and the last (it stops
    wherever the run stops), resampled, minus merged laps: those longer than
    `MAX_LAP_LENGTH_RATIO` times the median."""
    middle_ids = np.unique(lap_ids)[1:-1]
    laps = [resample(x[lap_ids == i], y[lap_ids == i]) for i in middle_ids]
    if not laps:
        return []
    longest_m = MAX_LAP_LENGTH_RATIO * np.median([lap.length_m for lap in laps])
    return [lap for lap in laps if lap.length_m <= longest_m]


def resample(x: FloatArray, y: FloatArray, spacing_m: float = SPACING_M) -> IdealLap:
    """The loop through `x, y` (closed back to the first point), redrawn with a
    point every `spacing_m` meters, starting at the first point."""
    xc, yc = np.append(x, x[0]), np.append(y, y[0])
    along = distance_driven(xc, yc)
    length_m = float(along[-1])
    grid = np.arange(0.0, length_m, spacing_m)
    return IdealLap(
        np.interp(grid, along, xc), np.interp(grid, along, yc), grid, length_m
    )


def find_medoid(laps: Sequence[IdealLap]) -> int:
    """The index of the lap the other laps are closest to, on average: the most
    typical line.

    For each lap, every point of the other laps is measured to its nearest point
    on it, and the lap with the smallest average distance wins.
    """
    if len(laps) == 1:
        return 0

    def spread(i: int) -> float:
        others = [lap for j, lap in enumerate(laps) if j != i]
        x = np.concatenate([lap.x for lap in others])
        y = np.concatenate([lap.y for lap in others])
        return mean_distance(laps[i], x, y)

    return min(range(len(laps)), key=spread)


def mean_distance(path: IdealLap, x: FloatArray, y: FloatArray) -> float:
    """Average distance from each point to its nearest point on `path`, in meters."""
    distances, _ = cKDTree(np.column_stack([path.x, path.y])).query(
        np.column_stack([x, y])
    )
    return float(np.mean(distances))


def smooth_loop(path: IdealLap) -> IdealLap:
    """`path` through a periodic smoothing spline, resampled from its first point.

    The spline strays from the path's points by about `SMOOTHING_M` (RMS), which
    irons out jitter and small hooks without moving the line.
    """
    # A periodic spline treats its last point as the first, so close the loop.
    xc, yc = np.append(path.x, path.x[0]), np.append(path.y, path.y[0])
    tck, _ = splprep([xc, yc], s=len(path.x) * SMOOTHING_M**2, per=1)
    # Sample densely, then resample by distance so the points are evenly spaced.
    u = np.linspace(0.0, 1.0, 10 * len(path.x), endpoint=False)
    dense = np.asarray(splev(u, cast(Any, tck)))
    return resample(dense[0], dense[1])

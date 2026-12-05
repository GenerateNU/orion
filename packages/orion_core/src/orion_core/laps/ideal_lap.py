"""The run's ideal lap: the line every position's lap percent is measured along.

Shared by the pipeline (lap_progress_step, which measures every position along it)
and the backend (GET /runs/{run_id}/ideal-lap, which draws it). Both build it the
same way, from the same rows: `label_positions_by_lap`, then `ideal_lap_for_run`. See
docs/lap_progress.md.

Positions are numpy arrays of local x/y meters (see `to_local_xy`), in time order.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
import pandas as pd
from numpy.typing import ArrayLike, NDArray
from scipy.interpolate import splev, splprep
from scipy.spatial import cKDTree

FloatArray = NDArray[np.float64]
IntArray = NDArray[np.int64]

# Mean Earth radius, used to turn latitude/longitude angles into meters.
EARTH_RADIUS_M = 6_371_000.0
# Distance between the points of the ideal lap, in meters.
SPACING_M = 1.0
# How far, as an RMS, smoothing may move the ideal lap off the medoid lap's points
# to iron out GPS jitter, in meters.
SMOOTHING_M = 0.25
# A lap longer than this times the median lap can't be the ideal lap: it's two laps
# merged by a missed crossing.
MAX_LAP_LENGTH_RATIO = 1.5


def to_local_xy(lat: ArrayLike, lon: ArrayLike) -> tuple[FloatArray, FloatArray]:
    """Latitude/longitude in degrees to meters east (x) and north (y) of the first point."""
    lat = np.asarray(lat, dtype=np.float64)
    lon = np.asarray(lon, dtype=np.float64)
    if lat.size == 0:
        return lat, lon
    x = EARTH_RADIUS_M * np.radians(lon - lon[0]) * np.cos(np.radians(lat[0]))
    y = EARTH_RADIUS_M * np.radians(lat - lat[0])
    return x, y


def from_local_xy(
    x: ArrayLike, y: ArrayLike, origin_lat: float, origin_lon: float
) -> tuple[FloatArray, FloatArray]:
    """Undo `to_local_xy`: meters east/north of (origin_lat, origin_lon) to degrees."""
    x = np.asarray(x, dtype=np.float64)
    y = np.asarray(y, dtype=np.float64)
    lat = origin_lat + np.degrees(y / EARTH_RADIUS_M)
    lon = origin_lon + np.degrees(x / (EARTH_RADIUS_M * np.cos(np.radians(origin_lat))))
    return lat, lon


def headings(x: FloatArray, y: FloatArray) -> tuple[FloatArray, FloatArray]:
    """Unit direction of travel at each point, from its neighbors.

    (0, 0) where the car isn't moving.
    """
    if len(x) < 2:
        return np.zeros(len(x)), np.zeros(len(y))
    dx, dy = np.gradient(x), np.gradient(y)
    length = np.hypot(dx, dy)
    safe_length = np.where(length > 0, length, 1.0)
    return dx / safe_length, dy / safe_length


def distance_driven(x: FloatArray, y: FloatArray) -> FloatArray:
    """Total distance driven up to each point, in meters. 0 at the first point."""
    steps_m = np.hypot(np.diff(x), np.diff(y))
    return np.concatenate(([0.0], np.cumsum(steps_m)))[: len(x)]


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


@dataclass(frozen=True)
class RunIdealLap:
    """A run's ideal lap, and the frame of reference it was built in.

    `x`, `y` and `lap_ids` are every position of the run, in local meters (see
    `to_local_xy`), with the lap each falls in: what the pipeline measures along
    the ideal lap. `origin_lat`/`origin_lon` is the run's first position, where
    x = y = 0: `from_local_xy` turns `ideal` back into latitude/longitude.
    """

    ideal: IdealLap
    x: FloatArray
    y: FloatArray
    lap_ids: IntArray
    origin_lat: float
    origin_lon: float


def label_positions_by_lap(positions: pd.DataFrame, laps: pd.DataFrame) -> pd.DataFrame:
    """The run's positions, each with the `lap_id` of the lap it falls in.

    Args:
        positions: `time`, `lattitude`, `longitude` of every estimated position
            (`select_estimated_positions`), in time order.
        laps: `lap_id`, `start_time`, `end_time` of every lap (`select_laps`), in
            lap order. Not empty.

    Returns:
        `positions` with a `lap_id` column: the input `ideal_lap_for_run` takes.
    """
    return positions.assign(lap_id=assign_lap_ids(positions["time"], laps))


def ideal_lap_for_run(positions: pd.DataFrame) -> RunIdealLap | None:
    """The run's ideal lap, from its positions with their laps (`label_positions_by_lap`).

    Args:
        positions: `time`, `lattitude`, `longitude` and `lap_id` of every
            estimated position, in time order.

    Returns:
        The ideal lap and the positions it was built from. None without
        positions, or with fewer than 3 laps (no middle lap to build it from).
    """
    if positions.empty:
        return None
    x, y = to_local_xy(positions["lattitude"], positions["longitude"])
    lap_ids = positions["lap_id"].to_numpy(dtype=np.int64)
    ideal = build_ideal_lap(x, y, lap_ids)
    if ideal is None:
        return None
    return RunIdealLap(
        ideal=ideal,
        x=x,
        y=y,
        lap_ids=lap_ids,
        origin_lat=float(positions["lattitude"].iloc[0]),
        origin_lon=float(positions["longitude"].iloc[0]),
    )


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

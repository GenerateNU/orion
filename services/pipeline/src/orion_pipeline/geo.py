"""Latitude/longitude <-> local east/north meters, flat-Earth around an origin.

Fine at track scale: over a few km the error is far below GPS noise.
"""

import numpy as np
from numpy.typing import ArrayLike, NDArray

# Mean Earth radius; one degree of latitude is ~111,195 m
EARTH_RADIUS_M = 6_371_000.0

FloatArray = NDArray[np.float64]


def to_local_xy(
    lat: ArrayLike, lon: ArrayLike, origin: tuple[float, float] | None = None
) -> tuple[FloatArray, FloatArray]:
    """Degrees -> meters east (x) and north (y) of origin, or of the first point if None."""
    lat = np.asarray(lat, dtype=np.float64)
    lon = np.asarray(lon, dtype=np.float64)
    if origin is None:
        if lat.size == 0:
            return lat, lon
        origin = (float(lat.flat[0]), float(lon.flat[0]))
    origin_lat, origin_lon = origin
    x = EARTH_RADIUS_M * np.radians(lon - origin_lon) * np.cos(np.radians(origin_lat))
    y = EARTH_RADIUS_M * np.radians(lat - origin_lat)
    return x, y


def to_lat_lon(
    x: ArrayLike, y: ArrayLike, origin: tuple[float, float]
) -> tuple[FloatArray, FloatArray]:
    """Meters east/north of origin -> (latitude, longitude) in degrees. Inverse of to_local_xy."""
    origin_lat, origin_lon = origin
    lat = origin_lat + np.degrees(np.asarray(y) / EARTH_RADIUS_M)
    lon = origin_lon + np.degrees(
        np.asarray(x) / (EARTH_RADIUS_M * np.cos(np.radians(origin_lat)))
    )
    return lat, lon


def headings(x: FloatArray, y: FloatArray) -> tuple[FloatArray, FloatArray]:
    """Unit direction of travel at each point, from its neighbors; (0, 0) when stopped."""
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

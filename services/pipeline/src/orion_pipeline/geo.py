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

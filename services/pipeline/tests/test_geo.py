import numpy as np
import pandas as pd
import pytest

from orion_pipeline.geo import to_lat_lon, to_local_xy

# Written out instead of imported, so a wrong constant in the code gets caught
ONE_DEGREE_M = 6_371_000.0 * np.pi / 180


def test_first_point_is_the_default_origin():
    x, y = to_local_xy(pd.Series([42.0]), pd.Series([-71.0]))
    assert x.tolist() == pytest.approx([0.0])
    assert y.tolist() == pytest.approx([0.0])


def test_north_and_east():
    x, y = to_local_xy([0.0, 1.0, 0.0], [0.0, 0.0, 1.0])
    assert x.tolist() == pytest.approx([0.0, 0.0, ONE_DEGREE_M])
    assert y.tolist() == pytest.approx([0.0, ONE_DEGREE_M, 0.0])


def test_east_shrinks_with_latitude():
    x, _ = to_local_xy([60.0, 60.0], [0.0, 1.0])
    assert x[1] == pytest.approx(ONE_DEGREE_M * 0.5)


def test_explicit_origin():
    x, y = to_local_xy(43.0, -70.0, origin=(42.0, -70.0))
    assert float(x) == pytest.approx(0.0)
    assert float(y) == pytest.approx(ONE_DEGREE_M)


def test_empty():
    x, y = to_local_xy([], [])
    assert x.size == 0 and y.size == 0


def test_to_lat_lon_undoes_to_local_xy():
    origin = (42.34, -71.09)
    lat, lon = np.array([42.34, 42.35, 42.3412]), np.array([-71.09, -71.1, -71.0805])
    back = to_lat_lon(*to_local_xy(lat, lon, origin), origin)
    np.testing.assert_allclose(back, (lat, lon), rtol=0, atol=1e-12)

from datetime import datetime
from typing import Any, cast
from unittest.mock import MagicMock, call

import numpy as np
import pandas as pd
import pytest

from orion_pipeline.geo import to_lat_lon, to_local_xy
from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.lap_progress_step.lap_progress_step import LapProgressStep
from orion_pipeline.steps.lap_progress_step.lap_progress_utils import assign_lap_ids

ORIGIN_LAT, ORIGIN_LON = 42.34, -71.09
START = datetime(2026, 1, 1, 12, 0, 0)
DT_S = 0.1

# A stadium: two 200 m straights joined by 50 m-radius half circles.
STRAIGHT_M, RADIUS_M = 200.0, 50.0
PERIMETER_M = 2 * STRAIGHT_M + 2 * np.pi * RADIUS_M


def stadium(u: np.ndarray, offset_m: np.ndarray | float = 0.0):
    """Point at fraction `u` of the centerline, shifted `offset_m` to the left.

    Starts at the middle of the bottom straight, driving +x (counterclockwise).
    """
    d = (np.asarray(u) % 1.0) * PERIMETER_M
    half = STRAIGHT_M / 2
    arc = np.pi * RADIUS_M
    x, y, nx, ny = (np.zeros_like(d) for _ in range(4))
    legs = [
        d < half,
        (d >= half) & (d < half + arc),
        (d >= half + arc) & (d < half + arc + STRAIGHT_M),
        (d >= half + arc + STRAIGHT_M) & (d < half + 2 * arc + STRAIGHT_M),
        d >= half + 2 * arc + STRAIGHT_M,
    ]
    # Bottom straight, heading +x. Left is +y.
    m = legs[0] | legs[4]
    along = np.where(legs[0], d, d - PERIMETER_M)
    x[m], y[m], nx[m], ny[m] = along[m], 0.0, 0.0, 1.0
    # Right half circle, centered (half, R).
    m = legs[1]
    a = (d[m] - half) / RADIUS_M - np.pi / 2
    x[m], y[m] = half + RADIUS_M * np.cos(a), RADIUS_M + RADIUS_M * np.sin(a)
    nx[m], ny[m] = -np.cos(a), -np.sin(a)
    # Top straight, heading -x.
    m = legs[2]
    x[m], y[m], nx[m], ny[m] = half - (d[m] - half - arc), 2 * RADIUS_M, 0.0, -1.0
    # Left half circle, centered (-half, R).
    m = legs[3]
    a = (d[m] - half - arc - STRAIGHT_M) / RADIUS_M + np.pi / 2
    x[m], y[m] = -half + RADIUS_M * np.cos(a), RADIUS_M + RADIUS_M * np.sin(a)
    nx[m], ny[m] = -np.cos(a), -np.sin(a)
    return x + offset_m * nx, y + offset_m * ny


def drive(laps: list[dict[str, Any]], start_u: float = 0.0, end_u: float = 1.0):
    """Sample a run that drives the given laps around the stadium.

    Each lap dict has `speed` (m/s, base), `line` (meters left of the
    centerline, as an amplitude that varies around the lap), and optionally
    `wiggle` (a second, shorter-period line change) and `loops` (how many times
    round the lap goes, for merged laps, default 1).

    Args:
        laps: One dict per lap, as above.
        start_u: Where on the track the first lap starts.
        end_u: Where on the track the last lap ends.

    Returns:
        (positions frame, laps frame, track fraction of each point).
    """
    us, offsets, lap_ids = [], [], []
    for i, lap in enumerate(laps):
        at = start_u if i == 0 else 0.0
        stop = end_u if i == len(laps) - 1 else float(lap.get("loops", 1))
        while at < stop:
            # Slower in the corners, so speed varies within the lap too.
            v = lap["speed"] * (1 - 0.3 * np.cos(4 * np.pi * at) ** 2)
            us.append(at % 1.0)
            # Zero at the gate, so the line is continuous from lap to lap.
            offsets.append(
                lap["line"] * np.sin(4 * np.pi * at)
                + lap.get("wiggle", 0.0) * np.sin(6 * np.pi * at)
            )
            lap_ids.append(i + 1)
            at += v * DT_S / PERIMETER_M
    u = np.array(us)
    x, y = stadium(u, np.array(offsets))
    positions = track_frame(x, y)
    positions["lap_id"] = lap_ids
    lap_rows = (
        positions.groupby("lap_id")["time"]
        .agg(start_time="min", end_time="max")
        .reset_index()
    )
    # Laps meet: each ends where the next starts, like the lap step writes them.
    lap_rows["end_time"] = [
        *lap_rows["start_time"].iloc[1:],
        lap_rows["end_time"].iloc[-1],
    ]
    return positions.drop(columns="lap_id"), lap_rows, u


def track_frame(x: np.ndarray, y: np.ndarray) -> pd.DataFrame:
    lat, lon = to_lat_lon(x, y, (ORIGIN_LAT, ORIGIN_LON))
    time = START + pd.to_timedelta(np.arange(len(x)) * DT_S, unit="s")
    return pd.DataFrame({"time": time, "latitude": lat, "longitude": lon})


def run_step(
    positions: pd.DataFrame, laps: pd.DataFrame, requested_lap_id: int | None = None
):
    """Run the step without a database, with the user's pick in `reference_lap`.

    Returns (the frame written to `lap_progress`, or None if nothing was written;
    the writer mock).
    """
    reader = MagicMock()
    requested = pd.DataFrame(
        {
            "run_id": ["run-1"],
            "requested_lap_id": [requested_lap_id],
            "used_lap_id": [None],
        }
    )
    reader.read_frame.side_effect = [laps, requested, positions]
    writer = MagicMock()
    LapProgressStep(reader=reader, writer=writer).run(
        RunContext(run_id="run-1", gps_time_offset_s=0)
    )
    return written_to(writer, "lap_progress"), writer


def written_to(writer: MagicMock, table: str) -> pd.DataFrame | None:
    """The frame the step appended to `table`, or None if it appended none."""
    frames = [c.args[1] for c in writer.append.call_args_list if c.args[0] == table]
    return frames[0] if frames else None


VARIED_LAPS = [
    {"speed": 20.0, "line": 0.0},
    {"speed": 22.0, "line": 0.5},
    {"speed": 30.0, "line": 3.0},
    {"speed": 25.0, "line": -2.5, "wiggle": 1.5},
    {"speed": 18.0, "line": 2.0, "wiggle": -2.0},
    {"speed": 27.0, "line": -1.0},
    {"speed": 21.0, "line": 1.5},
]


def percent_at(progress: pd.DataFrame, u: np.ndarray, lap_id: int, grid: np.ndarray):
    """One lap's percentage at track fractions `grid`, interpolated."""
    mask = (progress["lap_id"] == lap_id).to_numpy()
    lap_percent = progress.loc[mask, "lap_percent"].astype(float).to_numpy()
    return np.interp(grid, u[mask], lap_percent)


def test_same_place_gets_same_percentage_across_speeds_and_lines():
    positions, laps, u = drive(VARIED_LAPS)
    progress, _ = run_step(positions, laps)

    assert list(progress.columns) == ["run_id", "time", "lap_id", "lap_percent"]
    assert (progress["run_id"] == "run-1").all()
    assert (
        progress["lap_id"].tolist() == assign_lap_ids(positions["time"], laps).tolist()
    )
    assert progress["lap_percent"].notna().all()
    grid = np.linspace(0.02, 0.98, 49)
    per_lap = np.array([percent_at(progress, u, lap, grid) for lap in laps["lap_id"]])
    spread = per_lap.max(axis=0) - per_lap.min(axis=0)
    assert spread.max() < 1.0
    # And it tracks distance around the track, not time.
    assert per_lap.mean(axis=0) == pytest.approx(100 * grid, abs=1.5)


def test_percentages_rise_through_each_lap_without_jumps():
    positions, laps, _ = drive(VARIED_LAPS, start_u=0.4, end_u=0.7)
    progress, _ = run_step(positions, laps)

    for _, lap in progress.groupby("lap_id"):
        steps = np.diff(lap["lap_percent"].astype(float).to_numpy())
        assert (steps >= 0).all()
        # At most 30 m/s * 0.1 s = 3 m per point, under 0.5% of the lap.
        assert steps.max() < 0.6


def test_hairpin_parallel_sections_never_swap():
    # Out and back along two straights 8 m apart, joined by tight turns, at
    # 25 m/s (2.5 m per point), five times.
    step_m, straight, r = 2.5, 300.0, 4.0
    out = np.arange(0, straight, step_m)
    turn = np.arange(0, np.pi, step_m / r)
    x = np.concatenate(
        [out, straight + r * np.sin(turn), straight - out, -r * np.sin(turn)]
    )
    y = np.concatenate(
        [0 * out, r - r * np.cos(turn), 0 * out + 2 * r, r + r * np.cos(turn)]
    )
    n = len(x)
    positions = track_frame(np.tile(x, 5), np.tile(y, 5))
    starts = positions["time"].iloc[::n].tolist()
    laps = pd.DataFrame(
        {
            "lap_id": range(1, 6),
            "start_time": starts,
            "end_time": [*starts[1:], positions["time"].iloc[-1]],
        }
    )
    progress, _ = run_step(positions, laps)

    percent = progress["lap_percent"].astype(float).to_numpy()
    for k in range(5):
        lap = percent[k * n : (k + 1) * n]
        assert not np.isnan(lap).any()
        assert np.abs(np.diff(lap)).max() < 1.0
    # 50 m down the return straight is well past halfway, not mirrored onto the
    # outbound straight 8 m away.
    back = 2 * n + len(out) + len(turn) + np.arange(20, 24)
    assert percent[back].min() > 50


def test_every_point_gets_a_percentage_even_off_track_and_stopped():
    positions, laps, u = drive(VARIED_LAPS)
    x, y = to_local_xy(positions["latitude"], positions["longitude"])
    lap3 = assign_lap_ids(positions["time"], laps) == 3
    # In lap 3, ease 30 m off the track into a "pit lane" and back...
    detour = lap3 & (u > 0.02) & (u < 0.2)
    bump = np.sin(np.pi * (u - 0.02) / 0.18) ** 2
    y = np.where(detour, y - 30 * bump, y)
    # ...then stop on track for a while.
    stopped = np.flatnonzero(lap3 & (u > 0.3) & (u < 0.32))
    x[stopped], y[stopped] = x[stopped[0]], y[stopped[0]]
    positions[["latitude", "longitude"]] = np.column_stack(
        to_lat_lon(x, y, (ORIGIN_LAT, ORIGIN_LON))
    )
    progress, _ = run_step(positions, laps)

    assert len(progress) == len(positions)
    assert progress["lap_percent"].notna().all()
    lap = progress.loc[lap3, "lap_percent"].to_numpy()
    assert (np.diff(lap) >= 0).all()


def test_rerun_replaces_the_runs_rows():
    positions, laps, _ = drive(VARIED_LAPS[:4])
    _, writer = run_step(positions, laps)

    assert writer.method_calls[:3] == [
        call.delete_for_run("lap_progress", "run-1"),
        call.delete_for_run("ideal_lap", "run-1"),
        call.set_used_lap_id("run-1", None),
    ]
    tables = [c.args[0] for c in writer.append.call_args_list]
    assert tables == ["lap_progress", "ideal_lap"]


def test_writes_the_ideal_lap_it_measured_along():
    positions, laps, _ = drive(VARIED_LAPS)
    _, writer = run_step(positions, laps)
    ideal = written_to(writer, "ideal_lap")

    # One row a meter round the stadium, numbered from the start/finish line.
    assert ideal is not None
    assert len(ideal) == pytest.approx(PERIMETER_M, rel=0.02)
    assert (ideal["run_id"] == "run-1").all()
    assert (ideal["point"] == np.arange(len(ideal))).all()
    # Rising from 0 to just under 100: after the last point the loop closes.
    percent = ideal["lap_percent"].to_numpy()
    assert percent[0] == 0.0
    assert (np.diff(percent) > 0).all()
    assert percent[-1] < 100.0
    # On the track: every point within a few meters of the centerline.
    x, y = to_local_xy(ideal["latitude"], ideal["longitude"], (ORIGIN_LAT, ORIGIN_LON))
    cx, cy = stadium(np.linspace(0, 1, 5000, endpoint=False))
    gaps = np.hypot(x[:, None] - cx[None, :], y[:, None] - cy[None, :]).min(axis=1)
    assert gaps.max() < 4.0


# ---- The lap the ideal lap is built from -------------------------------------


def used_lap_id(writer: MagicMock) -> int | None:
    """The `used_lap_id` the step last wrote to `reference_lap`."""
    return cast(int | None, writer.set_used_lap_id.call_args.args[1])


def test_records_the_lap_it_picked_automatically(caplog):
    positions, laps, _ = drive(VARIED_LAPS)
    _, writer = run_step(positions, laps)

    # A middle lap: the first and last laps are never picked automatically.
    assert used_lap_id(writer) in range(2, len(VARIED_LAPS))
    assert "can't be used" not in caplog.text


def test_builds_the_ideal_lap_from_the_requested_lap():
    positions, laps, _ = drive(VARIED_LAPS)
    automatic, auto_writer = run_step(positions, laps)
    requested = 1 if used_lap_id(auto_writer) != 1 else 2
    progress, writer = run_step(positions, laps, requested_lap_id=requested)

    assert used_lap_id(writer) == requested
    # Measured along a different line, so the percentages move a little.
    assert not np.allclose(progress["lap_percent"], automatic["lap_percent"])


def test_a_requested_lap_the_run_doesnt_have_falls_back_with_a_warning(caplog):
    positions, laps, _ = drive(VARIED_LAPS)
    automatic, auto_writer = run_step(positions, laps)
    progress, writer = run_step(positions, laps, requested_lap_id=99)

    assert used_lap_id(writer) == used_lap_id(auto_writer)
    assert np.allclose(progress["lap_percent"], automatic["lap_percent"])
    assert "picked lap 99 can't be used" in caplog.text


# ---- Runs with fewer than 3 laps -------------------------------------------


def lap_percent(progress: pd.DataFrame, lap_id: int) -> np.ndarray:
    return progress.loc[progress["lap_id"] == lap_id, "lap_percent"].to_numpy(float)


def assert_every_lap_rises(progress: pd.DataFrame, positions: pd.DataFrame):
    assert len(progress) == len(positions)
    assert progress["lap_percent"].notna().all()
    for lap_id in progress["lap_id"].unique():
        assert (np.diff(lap_percent(progress, lap_id)) >= 0).all()


def one_lap(positions: pd.DataFrame) -> pd.DataFrame:
    """The laps frame for a run that's all one lap."""
    times = positions["time"]
    return pd.DataFrame(
        {"lap_id": [1], "start_time": [times.iloc[0]], "end_time": [times.iloc[-1]]}
    )


def assert_reads_0_to_100(progress: pd.DataFrame, lap_id: int):
    lap = lap_percent(progress, lap_id)
    assert lap[0] < 1
    assert lap[-1] > 99
    assert np.diff(lap).max() < 1.0


def test_with_two_laps_the_lap_that_drove_furthest_reads_0_to_100():
    # Lap 2 stops halfway round, so lap 1 drove furthest and is the ideal lap.
    positions, laps, _ = drive(VARIED_LAPS[:2], end_u=0.5)
    progress, writer = run_step(positions, laps)

    assert_every_lap_rises(progress, positions)
    assert_reads_0_to_100(progress, 1)
    # The ideal lap is open, which the dashboard can't draw, so `ideal_lap` gets an
    # empty frame (which `append` skips), but the run's old rows are still deleted.
    ideal = written_to(writer, "ideal_lap")
    assert ideal is not None and ideal.empty
    assert writer.delete_for_run.call_count == 2


def test_with_two_laps_a_lap_from_the_pits_reads_0_to_100():
    # Lap 1 drives 100 m out of the pits, joins the track at the line and goes
    # round once, so it drove furthest and is the ideal lap. Lap 2 stops 30% round
    # and is only measured against it.
    track, laps, _ = drive(VARIED_LAPS[:2], end_u=0.3)
    f = np.linspace(0, 1, 100, endpoint=False)
    pit = track_frame(-100 * (1 - f), -30 * (1 - f))
    positions = pd.concat([pit, track], ignore_index=True)
    positions["time"] = START + pd.to_timedelta(
        np.arange(len(positions)) * DT_S, unit="s"
    )
    laps[["start_time", "end_time"]] += pd.Timedelta(seconds=len(pit) * DT_S)
    laps.loc[0, "start_time"] = START
    progress, _ = run_step(positions, laps)

    assert_every_lap_rises(progress, positions)
    assert_reads_0_to_100(progress, 1)


def test_one_lap_reads_0_to_100():
    positions, laps, _ = drive(VARIED_LAPS[:1])
    progress, _ = run_step(positions, laps)

    assert_every_lap_rises(progress, positions)
    assert_reads_0_to_100(progress, 1)


def test_a_straight_drive_reads_0_to_100():
    # No loop at all: the ideal lap is the drive itself, not closed with a
    # straight line back.
    positions = track_frame(np.arange(0.0, 500.0, 2.0), np.zeros(250))
    progress, _ = run_step(positions, one_lap(positions))

    assert_every_lap_rises(progress, positions)
    assert_reads_0_to_100(progress, 1)


def test_a_parked_car_reads_zero():
    positions = track_frame(np.zeros(100), np.zeros(100))
    progress, _ = run_step(positions, one_lap(positions))

    assert len(progress) == len(positions)
    assert (progress["lap_percent"] == 0).all()


def test_empty_run_writes_nothing():
    reader = MagicMock()
    reader.read_frame.return_value = pd.DataFrame(
        columns=["time", "latitude", "longitude"]
    )
    writer = MagicMock()
    LapProgressStep(reader=reader, writer=writer).run(
        RunContext(run_id="run-1", gps_time_offset_s=0)
    )

    assert writer.delete_for_run.call_count == 2
    writer.append.assert_not_called()
    writer.set_used_lap_id.assert_called_once_with("run-1", None)


# ---- Bad matches ----------------------------------------------------------


def move_point(positions, index, to_u):
    """Positions with point `index` moved onto the centerline at fraction `to_u`."""
    x, y = stadium(np.array([to_u]))
    lat, lon = to_lat_lon(x, y, (ORIGIN_LAT, ORIGIN_LON))
    moved = positions.copy()
    moved.loc[index, ["latitude", "longitude"]] = [lat[0], lon[0]]
    return moved


@pytest.mark.parametrize(
    ("at_u", "to_u"),
    [
        (0.02, 0.12),  # ~70 m ahead on the same straight
        (0.10, 0.00),  # ~70 m behind on the same straight
    ],
)
def test_one_bad_point_mid_lap_leaves_the_rest_of_the_lap_rising(at_u, to_u):
    positions, laps, u = drive(VARIED_LAPS)
    lap3 = assign_lap_ids(positions["time"], laps) == 3
    bad = int(np.flatnonzero(lap3 & (u >= at_u))[0])
    clean, _ = run_step(positions, laps)
    progress, _ = run_step(move_point(positions, bad, to_u), laps)

    # The bad point's neighbors take their heading from it, so they may match
    # oddly too. Every other point is untouched.
    near_bad = np.abs(np.arange(len(u)) - bad) <= 1
    others = np.flatnonzero(lap3 & ~near_bad)
    got = progress["lap_percent"].to_numpy()[others]
    expected = clean["lap_percent"].to_numpy()[others]
    assert got == pytest.approx(expected, abs=0.1)
    assert (np.diff(got) >= 0).all()
    assert progress["lap_percent"].notna().all()

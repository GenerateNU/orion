from datetime import datetime, timedelta
from unittest.mock import MagicMock, call

import pandas as pd
import pytest

from orion_pipeline.runner.run_context import RunContext
from orion_pipeline.steps.clean_step.clean_step import CleanStep

START = datetime(2026, 1, 1, 12, 0, 0)


def raw_page(*offsets_s: float, raw_tag: str = "speed_raw") -> pd.DataFrame:
    """Penelope rows for one tag at `START + offset` seconds."""
    return pd.DataFrame(
        {
            "time": [START + timedelta(seconds=s) for s in offsets_s],
            "raw_tag": raw_tag,
            "values": [1.0] * len(offsets_s),
        }
    )


def run_clean_step(
    pages: list[pd.DataFrame],
    run_span: tuple[datetime | None, datetime | None] = (None, None),
) -> MagicMock:
    """Run CleanStep over `pages` without a database, and return its mock writer.
    `run_span` is the first and last time of every reading Penelope has for the run."""
    reader = MagicMock()
    reader.iter_readings.return_value = iter(pages)
    reader.read_run_span.return_value = run_span
    writer = MagicMock()
    writer.read_sensor_map.return_value = {"speed_raw": "speed"}
    CleanStep(reader=reader, writer=writer).run(
        RunContext(run_id="run-1", gps_time_offset_s=0)
    )
    return writer


def test_sets_run_bounds_across_pages():
    writer = run_clean_step([raw_page(0, 5), raw_page(10, 42)])
    assert writer.set_run_bounds.call_args_list == [
        call("run-1", None, None),
        call("run-1", START, START + timedelta(seconds=42)),
    ]


def test_a_failed_run_is_left_without_bounds():
    # Bounds mean the cleaned data is complete, so a re-run that fails partway
    # mustn't keep the last run's
    reader = MagicMock()
    reader.iter_readings.return_value = iter([raw_page(0, 5)])
    writer = MagicMock()
    writer.read_sensor_map.return_value = {"speed_raw": "speed"}
    writer.append.side_effect = RuntimeError("database went away")

    with pytest.raises(RuntimeError):
        CleanStep(reader=reader, writer=writer).run(
            RunContext(run_id="run-1", gps_time_offset_s=0)
        )

    writer.set_run_bounds.assert_called_once_with("run-1", None, None)


def test_unmapped_readings_set_bounds_from_the_whole_run():
    # No mapped sensor (e.g. only network stats): still opened, to chart those
    span = (START, START + timedelta(minutes=5))
    writer = run_clean_step([], run_span=span)
    assert writer.set_run_bounds.call_args_list == [
        call("run-1", None, None),
        call("run-1", *span),
    ]


def test_no_readings_leaves_no_bounds():
    writer = run_clean_step([])
    assert writer.set_run_bounds.call_args_list == [call("run-1", None, None)] * 2

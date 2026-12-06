"""Estimated car state: the pipeline's 100 Hz output in OrionDB `estimated_car_state`."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

# Why a response has no positions; see StateDataResponse.missing_reason.
MissingReason = Literal[
    "pipeline_running",
    "pipeline_failed",
    "not_processed",
    "no_gps",
    "gps_no_fix",
    "car_not_moving",
    "gps_dropouts",
    "outside_window",
]


class StateDataResponse(BaseModel):
    """Estimated car positions for one run between `start` and `end`:
    `positions[i]` is the `[lat, lon]` estimate at `time[i]`."""

    run_id: str = Field(description="Penelope run id.", examples=["run-123"])
    start: datetime = Field(description="Inclusive lower time bound, as requested.")
    end: datetime = Field(description="Inclusive upper time bound, as requested.")
    time: list[datetime] = Field(
        default_factory=list,
        description="Row timestamps (UTC), ascending.",
        examples=[["2026-10-01T14:02:11.000Z", "2026-10-01T14:02:11.010Z"]],
    )
    positions: list[tuple[float, float]] = Field(
        default_factory=list,
        description=(
            "`[latitude, longitude]` in degrees, same length as `time`. Lat-first, so it "
            "can be passed straight to Leaflet."
        ),
        examples=[[[42.3398, -71.0892], [42.3399, -71.0890]]],
    )
    lap_percent: list[float | None] = Field(
        default_factory=list,
        description=(
            "How far around the run's ideal lap each position is, 0-100, same length "
            "as `time`. `null` off track, or when the pipeline hasn't computed lap "
            "percents for the run."
        ),
        examples=[[41.7, 41.9]],
    )
    missing_reason: MissingReason | None = Field(
        default=None,
        description=(
            "Why `positions` is empty; null when it isn't. `pipeline_running`: the "
            "run's latest pipeline job is queued or running. `pipeline_failed`: it "
            "failed. `not_processed`: the run has no cleaned readings. `no_gps`: no "
            "GPS readings at all (the GPS wasn't logging). `gps_no_fix`: the GPS "
            "logged its fix mode but never got a fix, so it recorded no coordinates. "
            "`car_not_moving`: the wheel speed never reached ~4.5 mph (2 m/s), too "
            "slow to start the position estimate; without wheel speed, every GPS "
            "location is within 10 m. `gps_dropouts`: the car went faster than that, "
            "but the GPS had no fix while it did, so the estimate never started. "
            "`outside_window`: the run has positions, just not between `start` and "
            "`end`."
        ),
        examples=[None],
    )
    gps_no_fix_s: float = Field(
        default=0.0,
        description=(
            "Seconds between `start` and `end` with no GPS coordinate for over 2 s "
            "(no satellite fix, or the GPS not logging). Positions there are "
            "estimated from speed and gyro alone, or missing."
        ),
        examples=[245.3],
    )

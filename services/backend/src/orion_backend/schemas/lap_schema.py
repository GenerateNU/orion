"""Laps of a run, from OrionDB `laps`, and the ideal lap they're measured along."""

from datetime import datetime

from pydantic import BaseModel, Field


class LapResponse(BaseModel):
    """One detected lap, as listed by `GET /runs/{run_id}/laps`."""

    lap_id: int = Field(description="Starts at 1 for every run.", examples=[3])
    start_time: datetime = Field(description="When the lap crossed the line (UTC).")
    end_time: datetime = Field(description="When the next crossing was (UTC).")
    duration_s: float = Field(
        description="`end_time - start_time` in seconds.", examples=[39.93]
    )


class IdealLapResponse(BaseModel):
    """The run's ideal lap (see docs/lap_progress.md): the ruler every
    `lap_percent` is measured along. `positions[i]` is `lap_percent[i]` of the way
    round, starting at the start/finish line; after the last point the loop closes
    back to the first."""

    run_id: str = Field(description="Penelope run id.", examples=["run-123"])
    length_m: float = Field(description="Length of the loop, in meters.", examples=[812.4])
    positions: list[tuple[float, float]] = Field(
        description=(
            "`[latitude, longitude]` in degrees, one point every meter from the "
            "start/finish line."
        ),
        examples=[[[42.3398, -71.0892], [42.3398, -71.0891]]],
    )
    lap_percent: list[float] = Field(
        description="How far round the lap each point is, 0-100, ascending.",
        examples=[[0.0, 0.123]],
    )

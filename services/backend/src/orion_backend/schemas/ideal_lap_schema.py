"""A run's ideal lap: the line the pipeline measures every lap percent along."""

from pydantic import BaseModel, Field


class IdealLapResponse(BaseModel):
    """The run's ideal lap as `GET /runs/{run_id}/ideal-lap` returns it: a closed loop
    from the start/finish line, `positions[i]` at `lap_percent[i]` of the way round.
    After the last point the loop returns to the first."""

    run_id: str = Field(description="Penelope run id.", examples=["run-123"])
    length_m: float = Field(
        description="Length of the loop, in meters.", examples=[1180.4]
    )
    positions: list[tuple[float, float]] = Field(
        description="`[lat, lon]` of each point, one every meter round the loop.",
        examples=[[[42.3398, -71.0892], [42.3398, -71.0891]]],
    )
    lap_percent: list[float] = Field(
        description=(
            "How far round the loop each point is, 0-100 (from 0 at the line), same "
            "length as `positions`: the same lap percent the pipeline gives positions."
        ),
        examples=[[0.0, 0.08]],
    )

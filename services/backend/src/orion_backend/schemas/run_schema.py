from datetime import datetime
from typing import Annotated

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    computed_field,
)


class RunResponse(BaseModel):
    """A run (one session on the car) as listed by `GET /runs`."""

    model_config = ConfigDict(from_attributes=True)

    run_id: str = Field(
        description="Penelope run id. Used as `{run_id}` in every per-run route.",
        examples=["run-123"],
    )
    name: str | None = Field(
        default=None,
        description=(
            "Display name set with `PUT /runs/{run_id}/name`. `null` means the default, "
            '"Run" and the first 8 characters of `run_id`.'
        ),
        examples=["Skidpad tuning"],
    )
    start_time: datetime | None = Field(
        description=(
            "Timestamp of the run's first reading (UTC). `null` until the pipeline's "
            "clean step has run."
        ),
        examples=["2026-10-01T14:02:11Z"],
    )
    end_time: datetime | None = Field(
        description=(
            "Timestamp of the run's last reading (UTC). `null` until the pipeline's "
            "clean step has run."
        ),
        examples=["2026-10-01T14:31:40Z"],
    )
    created_at: datetime = Field(
        description=(
            "When OrionDB first saw this run (`POST /runs`, or its first pipeline job "
            "was queued), not when it was driven."
        ),
        examples=["2026-10-02T09:00:00Z"],
    )
    run_time: datetime | None = Field(
        default=None,
        description=(
            "Penelope `run.time`: when the run was recorded (UTC). `null` if Penelope "
            "is not configured or unreachable."
        ),
        examples=["2026-07-11T16:42:18Z"],
    )

    # mypy can't type a decorator over @property; this is pydantic's documented fix.
    @computed_field(  # type: ignore[prop-decorator]
        description="`end_time - start_time` in seconds. `null` if either is `null`.",
        examples=[1769.0],
    )
    @property
    def duration_s(self) -> float | None:
        if self.start_time is None or self.end_time is None:
            return None
        return (self.end_time - self.start_time).total_seconds()


class RunRenameRequest(BaseModel):
    """Body of `PUT /runs/{run_id}/name`."""

    name: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] | None
    ) = Field(
        description=(
            "New display name, trimmed, at most 80 characters. `null` or an empty "
            "string resets it to the default."
        ),
        examples=["Skidpad tuning"],
    )


class RunLapSummaryResponse(BaseModel):
    """A run's lap count and fastest lap, from OrionDB `laps`, as returned by
    `GET /runs/{run_id}/laps/summary`."""

    run_id: str = Field(description="Penelope run id.", examples=["run-123"])
    lap_count: int = Field(
        description="Laps the lap step detected. `0` until it has run.",
        examples=[15],
    )
    best_lap_id: int | None = Field(
        description=(
            "`lap_id` of the fastest lap (the earliest on a tie). `null` when there "
            "are no laps."
        ),
        examples=[3],
    )
    best_lap_time_s: float | None = Field(
        description=(
            "The fastest lap's `end_time - start_time` in seconds. `null` when there "
            "are no laps."
        ),
        examples=[39.93],
    )


class LapResponse(BaseModel):
    """One lap: from one start/finish line crossing to the next."""

    lap_id: int = Field(description="Lap number within the run, from 1.", examples=[3])
    start_time: datetime = Field(description="When the lap starts (UTC).")
    end_time: datetime = Field(description="When the lap ends (UTC).")


class RunLapsResponse(BaseModel):
    """Every lap of one run, in order, as returned by `GET /runs/{run_id}/laps`."""

    run_id: str = Field(description="Penelope run id.", examples=["run-123"])
    laps: list[LapResponse] = Field(
        description="In lap order. Empty until the lap step has run."
    )


# ----------------------------------------------------------------------------
# DEPRECATED: User currently has no reason to create or update run
# information. This is handled by pipeline
# ----------------------------------------------------------------------------
class RunCreateRequest(BaseModel):
    """Body of `POST /runs`. `created_at` is set by the database."""

    run_id: str = Field(
        min_length=1,
        description="Penelope run id. Must be unique.",
        examples=["run-123"],
    )
    start_time: datetime | None = Field(
        default=None,
        description="Timestamp of the run's first reading (UTC).",
        examples=["2026-10-01T14:02:11Z"],
    )
    end_time: datetime | None = Field(
        default=None,
        description="Timestamp of the run's last reading (UTC).",
        examples=["2026-10-01T14:31:40Z"],
    )


# ----------------------------------------------------------------------------
# DEPRECATED: User currently has no reason to create or update run
# information. This is handled by pipeline
# ----------------------------------------------------------------------------
class RunUpdateRequest(BaseModel):
    """Body of `PATCH /runs/{run_id}`. Only the fields sent are changed; send
    `null` to clear one."""

    start_time: datetime | None = Field(
        default=None,
        description="Timestamp of the run's first reading (UTC).",
        examples=["2026-10-01T14:02:11Z"],
    )
    end_time: datetime | None = Field(
        default=None,
        description="Timestamp of the run's last reading (UTC).",
        examples=["2026-10-01T14:31:40Z"],
    )

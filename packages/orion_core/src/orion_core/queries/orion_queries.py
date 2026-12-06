"""OrionDB statement builders. They build statements but never run them, so the
async backend and the sync pipeline can share them."""

from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import Select, delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import Insert, insert
from sqlalchemy.sql.dml import ReturningDelete, ReturningInsert, ReturningUpdate

from orion_core.models.orion import (
    CleanedData,
    EstimatedCarState,
    GraphTab,
    IdealLapPoint,
    Lap,
    LapProgress,
    PipelineRun,
    PipelineStatus,
    Run,
    SensorSources,
)


def select_sensor_sources() -> Select[*tuple[Any, ...]]:
    """Every Penelope tag we know how to map, and the generic sensor it maps to."""
    return select(
        SensorSources.source_data_type_name.label("raw_tag"),
        SensorSources.sensor,
    )


def select_cleaned_readings(
    run_id: str, sensors: Iterable[str]
) -> Select[datetime, str, list[float]]:
    """One run's cleaned readings for the given sensors."""
    return select(CleanedData.time, CleanedData.sensor, CleanedData.values).where(
        CleanedData.run_id == run_id,
        CleanedData.sensor.in_(list(sensors)),
    )


def select_estimated_positions(run_id: str) -> Select[datetime, float, float]:
    """Estimated (lat, lon) for one whole run, ordered by time."""
    return (
        select(
            EstimatedCarState.time,
            EstimatedCarState.latitude,
            EstimatedCarState.longitude,
        )
        .where(EstimatedCarState.run_id == run_id)
        .order_by(EstimatedCarState.time)
    )


def select_estimated_positions_between(
    run_id: str, start: datetime, end: datetime
) -> Select[datetime, float, float]:
    """Estimated (lat, lon) for one run in [start, end], ordered by time."""
    return (
        select(
            EstimatedCarState.time,
            EstimatedCarState.latitude,
            EstimatedCarState.longitude,
        )
        .where(
            EstimatedCarState.run_id == run_id,
            EstimatedCarState.time.between(start, end),
        )
        .order_by(EstimatedCarState.time)
    )


def select_run_has_positions(run_id: str) -> Select[bool]:
    """Whether the state step estimated any position for the run."""
    return select(exists().where(EstimatedCarState.run_id == run_id))


def select_run_has_readings(run_id: str) -> Select[bool]:
    """Whether the run has any cleaned reading."""
    return select(exists().where(CleanedData.run_id == run_id))


def select_gps_summary(
    run_id: str, location_sensor: str, mode_sensor: str
) -> Select[int, int, float, float, float, float]:
    """One row: how many GPS location and fix-mode readings the run has, and the
    bounding box of its locations (min/max lat, min/max lon; null without any)."""
    is_location = CleanedData.sensor == location_sensor
    lat = CleanedData.values[1]
    lon = CleanedData.values[2]
    return select(
        func.count().filter(is_location),
        func.count().filter(CleanedData.sensor == mode_sensor),
        func.min(lat).filter(is_location),
        func.max(lat).filter(is_location),
        func.min(lon).filter(is_location),
        func.max(lon).filter(is_location),
    ).where(
        CleanedData.run_id == run_id,
        CleanedData.sensor.in_([location_sensor, mode_sensor]),
    )


def select_top_reading(run_id: str, sensor: str) -> Select[float | None]:
    """The largest absolute first value among `sensor`'s readings for the run
    (null without any)."""
    return select(func.max(func.abs(CleanedData.values[1]))).where(
        CleanedData.run_id == run_id, CleanedData.sensor == sensor
    )


def select_reading_gaps(
    run_id: str, sensor: str, start: datetime, end: datetime, min_gap: timedelta
) -> Select[float, datetime | None, datetime | None]:
    """One row for `sensor`'s readings in [start, end]: the total seconds of the
    gaps longer than `min_gap` between consecutive readings, and the first and
    last reading's time (null without any)."""
    times = (
        select(
            CleanedData.time.label("time"),
            func.lag(CleanedData.time).over(order_by=CleanedData.time).label("prev"),
        )
        .where(
            CleanedData.run_id == run_id,
            CleanedData.sensor == sensor,
            CleanedData.time.between(start, end),
        )
        .subquery()
    )
    gap = times.c.time - times.c.prev
    return select(
        func.coalesce(func.sum(func.extract("epoch", gap)).filter(gap > min_gap), 0.0),
        func.min(times.c.time),
        func.max(times.c.time),
    )


def select_lap_percents(
    run_id: str, lap_ids: Iterable[int], start_percent: float, end_percent: float
) -> Select[int, datetime, float]:
    """Every estimated position in the given laps of one run with `lap_percent` in
    [start_percent, end_percent], ordered by lap, then time."""
    return (
        select(LapProgress.lap_id, LapProgress.time, LapProgress.lap_percent)
        .where(
            LapProgress.run_id == run_id,
            LapProgress.lap_id.in_(lap_ids),
            LapProgress.lap_percent.between(start_percent, end_percent),
        )
        .order_by(LapProgress.lap_id, LapProgress.time)
    )


def select_ideal_lap(run_id: str) -> Select[float, float, float]:
    """One run's ideal lap: (lat, lon, lap_percent) of each point, in order round
    the loop from the start/finish line."""
    return (
        select(
            IdealLapPoint.latitude, IdealLapPoint.longitude, IdealLapPoint.lap_percent
        )
        .where(IdealLapPoint.run_id == run_id)
        .order_by(IdealLapPoint.point)
    )


def select_runs() -> Select[Run]:
    """Every run, newest drive first."""
    return select(Run).order_by(Run.start_time.desc(), Run.run_id)


def select_processed_run_ids() -> Select[str]:
    """Ids of runs with at least one whole-pipeline job that succeeded without an
    error. Single-step jobs don't count: one step alone doesn't process a run."""
    return (
        select(PipelineRun.run_id)
        .where(
            PipelineRun.step.is_(None),
            PipelineRun.status == PipelineStatus.SUCCEEDED,
            PipelineRun.error.is_(None),
        )
        .distinct()
    )


def select_processed_runs() -> Select[Run]:
    """`select_runs`, limited to processed runs (see `select_processed_run_ids`)."""
    return select_runs().where(Run.run_id.in_(select_processed_run_ids()))


def select_pipeline_runs(
    run_id: str | None = None, status: str | None = None, limit: int = 50
) -> Select[PipelineRun]:
    """Pipeline jobs, newest first, optionally for one run and/or one status."""
    stmt = select(PipelineRun).order_by(
        PipelineRun.queued_at.desc(), PipelineRun.id.desc()
    )
    if run_id is not None:
        stmt = stmt.where(PipelineRun.run_id == run_id)
    if status is not None:
        stmt = stmt.where(PipelineRun.status == status)
    return stmt.limit(limit)


def select_active_pipeline_run(run_id: str) -> Select[PipelineRun]:
    """The run's queued or running job, if it has one."""
    return (
        select(PipelineRun)
        .where(
            PipelineRun.run_id == run_id,
            PipelineRun.status.in_([PipelineStatus.QUEUED, PipelineStatus.RUNNING]),
        )
        .limit(1)
    )


def select_next_queued_job() -> Select[PipelineRun]:
    """The oldest queued job, locked; SKIP LOCKED so two workers never claim the same one."""
    return (
        select(PipelineRun)
        .where(PipelineRun.status == PipelineStatus.QUEUED)
        .order_by(PipelineRun.queued_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    )


def select_run(run_id: str) -> Select[Run]:
    """One run by id."""
    return select(Run).where(Run.run_id == run_id)


def select_laps(run_id: str) -> Select[Lap]:
    """One run's detected laps, in lap order."""
    return select(Lap).where(Lap.run_id == run_id).order_by(Lap.lap_id)


def select_run_has_pipeline_runs(run_id: str) -> Select[bool]:
    """Whether any pipeline job references the run (its FK blocks a delete)."""
    return select(exists().where(PipelineRun.run_id == run_id))


def insert_run(
    run_id: str, start_time: datetime | None, end_time: datetime | None
) -> ReturningInsert[Run]:
    """Create a run, returning it. Returns no row if `run_id` already exists."""
    return (
        insert(Run)
        .values(run_id=run_id, start_time=start_time, end_time=end_time)
        .on_conflict_do_nothing(index_elements=[Run.run_id])
        .returning(Run)
    )


def update_run(run_id: str, **values: datetime | None) -> ReturningUpdate[Run]:
    """Set the given columns on a run, returning it. Returns no row if it doesn't exist."""
    return update(Run).where(Run.run_id == run_id).values(**values).returning(Run)


def delete_run(run_id: str) -> ReturningDelete[str]:
    """Delete a run, returning its id. Returns no row if it doesn't exist."""
    return delete(Run).where(Run.run_id == run_id).returning(Run.run_id)


def select_graph_tabs() -> Select[list[dict[str, Any]]]:
    """The saved graph tab list. Returns no row if nothing has been saved yet."""
    return select(GraphTab.tabs).where(GraphTab.id == 1)


def upsert_graph_tabs(tabs: list[dict[str, Any]]) -> Insert:
    """Replace the saved graph tab list with `tabs`, creating the row if needed."""
    stmt = insert(GraphTab).values(id=1, tabs=tabs)
    return stmt.on_conflict_do_update(
        index_elements=[GraphTab.id], set_={"tabs": stmt.excluded.tabs}
    )

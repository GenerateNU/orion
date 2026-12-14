"""OrionDB statement builders. They build statements but never run them, so the
async backend and the sync pipeline can share them."""

from collections.abc import Iterable
from datetime import datetime
from typing import Any

from sqlalchemy import Select, delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import Insert, insert
from sqlalchemy.sql.dml import ReturningDelete, ReturningInsert, ReturningUpdate

from orion_core.models.orion import (
    CleanedData,
    EstimatedCarState,
    GraphTabProfile,
    GraphTabShare,
    IdealLapPoint,
    Lap,
    LapProgress,
    PipelineRun,
    PipelineStatus,
    ReferenceLap,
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


def select_cleaned_readings_between(
    run_id: str, sensors: Iterable[str], start: datetime, end: datetime
) -> Select[datetime, str, list[float]]:
    """One run's cleaned readings for the given sensors with `start <= time <= end`,
    ordered by time. `cleaned_data.time` is naive UTC, so pass naive UTC bounds."""
    return (
        select_cleaned_readings(run_id, sensors)
        .where(CleanedData.time >= start, CleanedData.time <= end)
        .order_by(CleanedData.time)
    )


def select_run_is_cleaned(run_id: str) -> Select[bool]:
    """Whether the clean step has written any `cleaned_data` rows for the run."""
    return select(exists().where(CleanedData.run_id == run_id))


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
    """Ids of runs that can be opened: the clean step finished (bounds set), even
    if a later step failed."""
    return select(Run.run_id).where(Run.start_time.is_not(None))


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


def select_run_named(name: str, exclude_run_id: str) -> Select[str]:
    """Id of a run other than `exclude_run_id` already called `name` (ignoring case)."""
    return select(Run.run_id).where(
        func.lower(Run.name) == name.lower(), Run.run_id != exclude_run_id
    )


def select_laps(run_id: str) -> Select[Lap]:
    """One run's detected laps, in lap order."""
    return select(Lap).where(Lap.run_id == run_id).order_by(Lap.lap_id)


def select_reference_lap(run_id: str) -> Select[ReferenceLap]:
    """The run's `reference_lap` row. Returns no row if it has none yet."""
    return select(ReferenceLap).where(ReferenceLap.run_id == run_id)


def upsert_requested_lap_id(
    run_id: str, requested_lap_id: int | None
) -> ReturningInsert[ReferenceLap]:
    """Save the lap picked by a user to build the run's ideal lap from (None for
    automatic), creating its `reference_lap` row if needed, and return the row.
    Never changes the pipeline's `used_lap_id`."""
    stmt = insert(ReferenceLap).values(run_id=run_id, requested_lap_id=requested_lap_id)
    return (
        stmt.on_conflict_do_update(
            index_elements=[ReferenceLap.run_id],
            set_={"requested_lap_id": stmt.excluded.requested_lap_id},
        )
        .returning(ReferenceLap)
        # Refresh a row the session already loaded, rather than return it stale.
        .execution_options(populate_existing=True)
    )


def upsert_used_lap_id(run_id: str, used_lap_id: int | None) -> Insert:
    """Record the lap the run's ideal lap was built from, creating its
    `reference_lap` row if needed. Never changes the user's `requested_lap_id`."""
    stmt = insert(ReferenceLap).values(run_id=run_id, used_lap_id=used_lap_id)
    return stmt.on_conflict_do_update(
        index_elements=[ReferenceLap.run_id],
        set_={"used_lap_id": stmt.excluded.used_lap_id},
    )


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


def update_run_name(run_id: str, name: str | None) -> ReturningUpdate[Run]:
    """Rename a run (None clears the name), returning it. No row if it doesn't exist."""
    return update(Run).where(Run.run_id == run_id).values(name=name).returning(Run)


def delete_run(run_id: str) -> ReturningDelete[str]:
    """Delete a run, returning its id. Returns no row if it doesn't exist."""
    return delete(Run).where(Run.run_id == run_id).returning(Run.run_id)


def select_graph_tab_profiles() -> Select[*tuple[Any, ...]]:
    """Every profile's id, name and last change, without its tabs, ordered by name."""
    return select(
        GraphTabProfile.id, GraphTabProfile.name, GraphTabProfile.updated_at
    ).order_by(func.lower(GraphTabProfile.name))


def select_graph_tab_profile(profile_id: int) -> Select[GraphTabProfile]:
    """One profile with its tabs. Returns no row if it doesn't exist."""
    return select(GraphTabProfile).where(GraphTabProfile.id == profile_id)


def select_graph_tab_profile_named(
    name: str, exclude_id: int | None = None
) -> Select[int]:
    """Id of a profile other than `exclude_id` already called `name` (ignoring case)."""
    stmt = select(GraphTabProfile.id).where(
        func.lower(GraphTabProfile.name) == name.lower()
    )
    if exclude_id is not None:
        stmt = stmt.where(GraphTabProfile.id != exclude_id)
    return stmt


def insert_graph_tab_profile(
    name: str, tabs: list[dict[str, Any]]
) -> ReturningInsert[GraphTabProfile]:
    """Create a profile, returning it. A clashing name raises IntegrityError."""
    return (
        insert(GraphTabProfile).values(name=name, tabs=tabs).returning(GraphTabProfile)
    )


def update_graph_tab_profile_name(
    profile_id: int, name: str
) -> ReturningUpdate[GraphTabProfile]:
    """Rename a profile, returning it. No row if it doesn't exist."""
    return (
        update(GraphTabProfile)
        .where(GraphTabProfile.id == profile_id)
        .values(name=name)
        .returning(GraphTabProfile)
    )


def update_graph_tab_profile_tabs(
    profile_id: int, tabs: list[dict[str, Any]]
) -> ReturningUpdate[GraphTabProfile]:
    """Replace a profile's tabs, returning it. No row if it doesn't exist."""
    return (
        update(GraphTabProfile)
        .where(GraphTabProfile.id == profile_id)
        .values(tabs=tabs)
        .returning(GraphTabProfile)
    )


def delete_graph_tab_profile(profile_id: int) -> ReturningDelete[int]:
    """Delete a profile, returning its id. Returns no row if it doesn't exist."""
    return (
        delete(GraphTabProfile)
        .where(GraphTabProfile.id == profile_id)
        .returning(GraphTabProfile.id)
    )


def insert_graph_tab_share(
    share_id: str, tabs: list[dict[str, Any]]
) -> ReturningInsert[GraphTabShare]:
    """Store a frozen copy of a graph setup, returning it."""
    return insert(GraphTabShare).values(id=share_id, tabs=tabs).returning(GraphTabShare)


def select_graph_tab_share(share_id: str) -> Select[GraphTabShare]:
    """One shared setup. Returns no row if it doesn't exist."""
    return select(GraphTabShare).where(GraphTabShare.id == share_id)

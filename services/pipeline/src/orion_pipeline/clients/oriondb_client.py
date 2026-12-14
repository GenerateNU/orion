import logging
from datetime import datetime
from typing import Any, cast

import pandas as pd
import psycopg
from psycopg import sql
from sqlalchemy import delete

from orion_core.models import Base
from orion_core.queries.orion_queries import (
    select_sensor_sources,
    update_run,
    upsert_used_lap_id,
)
from orion_pipeline.clients.base_client import BaseClient

logger = logging.getLogger(__name__)


class OrionDBClient(BaseClient):
    """The only client steps write through."""

    def read_sensor_map(self) -> dict[str, str]:
        """Penelope raw tag -> generic sensor name, from `sensor_sources`."""
        df = self.read_frame(select_sensor_sources())
        return dict(zip(df["raw_tag"], df["sensor"], strict=True))

    def set_run_bounds(
        self, run_id: str, start_time: datetime | None, end_time: datetime | None
    ) -> None:
        """Write the run's first and last reading times to `runs`."""
        with self.engine.begin() as conn:
            conn.execute(update_run(run_id, start_time=start_time, end_time=end_time))
        logger.info("run %s bounds: %s -> %s", run_id, start_time, end_time)

    def set_used_lap_id(self, run_id: str, used_lap_id: int | None) -> None:
        """Write which lap the run's ideal lap was built from to `reference_lap`,
        keeping the user's pick."""
        with self.engine.begin() as conn:
            conn.execute(upsert_used_lap_id(run_id, used_lap_id))
        logger.info("run %s ideal lap built from lap %s", run_id, used_lap_id)

    def delete_for_run(self, table: str, run_id: str) -> None:
        """Delete all of `run_id`'s rows in `table`."""
        target = Base.metadata.tables[table]
        with self.engine.begin() as conn:
            deleted = conn.execute(delete(target).where(target.c.run_id == run_id))
        logger.info("deleted %d rows in %s for run %s", deleted.rowcount, table, run_id)

    def append(self, table: str, df: pd.DataFrame) -> None:
        """Append one page of rows to `table` with Postgres COPY, in its own transaction."""
        if df.empty:
            return
        copy_sql = sql.SQL("COPY {} ({}) FROM STDIN").format(
            sql.Identifier(table),
            sql.SQL(", ").join(map(sql.Identifier, df.columns)),
        )
        # astype(object) turns numpy scalars into Python ones psycopg can adapt.
        rows = df.astype(object).itertuples(index=False, name=None)
        with self.engine.begin() as conn:
            # Cast the raw connection as a psycopg connection instead of a generic DB-API
            raw_conn = cast(psycopg.Connection[Any], conn.connection.driver_connection)
            with raw_conn.cursor() as cur, cur.copy(copy_sql) as copy:
                for row in rows:
                    copy.write_row(row)
        logger.info("wrote %d rows to %s", len(df), table)

from abc import ABC, abstractmethod
from collections.abc import Iterator
from typing import Any, ClassVar, Literal

import pandas as pd
from sqlalchemy import Select

from orion_pipeline.clients.base_client import BaseClient
from orion_pipeline.clients.oriondb_client import OrionDBClient
from orion_pipeline.runner.run_context import RunContext


class PipelineStep(ABC):
    """One unit of work: extract → transform → write, page by page.

    Steps only talk through OrionDB tables, so any step can be re-run alone.
    """

    name: ClassVar[str]
    depends_on: ClassVar[tuple[str, ...]] = ()
    reads_from: ClassVar[Literal["penelope", "oriondb"]]
    output_table: ClassVar[str]

    # Columns the input is paged by, in sort order, handed to the client.
    # Together they must be unique.
    pagination_key: ClassVar[tuple[str, ...]]

    def __init__(self, reader: BaseClient, writer: OrionDBClient):
        self.reader = reader
        self.writer = writer

    @abstractmethod
    def extract(self, ctx: RunContext) -> Iterator[pd.DataFrame]:
        """Yield the step's input one page at a time."""

    @abstractmethod
    def transform(self, df: pd.DataFrame, ctx: RunContext) -> pd.DataFrame:
        """Pure pandas, no I/O. This is the part to unit test."""

    def prepare(self, ctx: RunContext) -> None:
        """Clear the run's old output so a re-run replaces it."""
        self.writer.delete_for_run(self.output_table, ctx.run_id)

    def write(self, df: pd.DataFrame, ctx: RunContext) -> None:
        """Write one transformed page."""
        self.writer.append(self.output_table, df)

    def run(self, ctx: RunContext) -> None:
        """Prepare, then transform and write each extracted page."""
        self.prepare(ctx)
        for page in self.extract(ctx):
            self.write(self.transform(page, ctx), ctx)

    def _read_whole_run(self, stmt: Select[*tuple[Any, ...]]) -> Iterator[pd.DataFrame]:
        """Yield `stmt`'s rows as a single page, or nothing if there are none."""
        df = self.reader.read_frame(stmt)
        if not df.empty:
            yield df

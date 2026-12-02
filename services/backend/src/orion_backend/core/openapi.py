"""Conventions that keep /docs self-documenting."""

from fastapi.routing import APIRoute
from typing import Any

from orion_backend.schemas.error_schema import ErrorResponse

TAGS_METADATA = [
    {"name": "health", "description": "Is the API up?"},
    {"name": "runs", "description": "Runs stored in OrionDB."},
    {"name": "laps", "description": "A run's laps and the ideal lap, from OrionDB."},
    {"name": "pipeline", "description": "Trigger and inspect pipeline jobs."},
    {"name": "sensors", "description": "Raw sensor data, read straight from Penelope."},
    {"name": "penelope", "description": "Runs recorded in Penelope (read-only)."},
    {"name": "graph-tabs", "description": "Dashboard graph tabs, shared by everyone."},
]


def generate_operation_id(route: APIRoute) -> str:
    """`runs-get_run` instead of FastAPI's long default ids."""
    return f"{route.tags[0]}-{route.name}"


def error_responses(*codes: int) -> dict[int | str, dict[str, Any]]:
    """Document our ErrorResponse on a route: `responses=error_responses(404)`."""
    return {code: {"model": ErrorResponse} for code in codes}

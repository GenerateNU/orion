"""Conventions that keep /docs self-documenting."""

from typing import Any

from fastapi.routing import APIRoute

from orion_backend.schemas.error_schema import ErrorResponse

TAGS_METADATA = [
    {"name": "health", "description": "Is the API up?"},
    {"name": "runs", "description": "Runs stored in OrionDB."},
    {"name": "pipeline", "description": "Trigger and inspect pipeline jobs."},
    {
        "name": "sensors",
        "description": (
            "Sensor data from Penelope; lagged GPS sensors of cleaned runs from "
            "OrionDB `cleaned_data`."
        ),
    },
    {"name": "state", "description": "Estimated car positions, from OrionDB."},
    {"name": "penelope", "description": "Runs recorded in Penelope (read-only)."},
    {"name": "graph-tab-profiles", "description": "Named dashboard graph setups."},
    {"name": "graph-tab-shares", "description": "Frozen graph setups for share links."},
]


def generate_operation_id(route: APIRoute) -> str:
    """`runs-get_run` instead of FastAPI's long default ids."""
    return f"{route.tags[0]}-{route.name}"


def error_responses(*codes: int) -> dict[int | str, dict[str, Any]]:
    """Document our ErrorResponse on a route: `responses=error_responses(404)`."""
    return {code: {"model": ErrorResponse} for code in codes}

from collections import Counter

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from orion_backend.core.exceptions import ConflictError, InvalidParameterError, NotFoundError
from orion_backend.repositories.graph_tab_profile_repository import GraphTabProfileRepository
from orion_backend.schemas.graph_tab_schema import (
    GraphTabRequest,
    ProfileCreateRequest,
    ProfileNameRequest,
    ProfileResponse,
    ProfileSummaryResponse,
)


class GraphTabProfileService:
    """Named graph tab setups. Names are unique ignoring case; each tab save
    replaces the profile's whole list, and the last save wins."""

    def __init__(self, db: AsyncSession):
        self.repository = GraphTabProfileRepository(db)

    async def list_profiles(self) -> list[ProfileSummaryResponse]:
        rows = await self.repository.list_profiles()
        return [ProfileSummaryResponse.model_validate(row) for row in rows]

    async def get_profile(self, profile_id: int) -> ProfileResponse:
        profile = await self.repository.get_profile(profile_id)
        if profile is None:
            raise NotFoundError("Profile", profile_id)
        return ProfileResponse.model_validate(profile)

    async def create_profile(self, body: ProfileCreateRequest) -> ProfileResponse:
        """409 if the name is taken (ignoring case); 422 on duplicate tab or graph ids."""
        check_tab_ids(body.tabs)
        await self._check_name_free(body.name)
        try:
            profile = await self.repository.create_profile(
                body.name, [tab.model_dump() for tab in body.tabs]
            )
        except IntegrityError as exc:
            # Lost a race with a concurrent create or rename to the same name.
            raise _name_taken(body.name) from exc
        return ProfileResponse.model_validate(profile)

    async def rename_profile(
        self, profile_id: int, body: ProfileNameRequest
    ) -> ProfileSummaryResponse:
        """409 if another profile has the name (ignoring case). Renaming a profile
        to its own name in another case is fine."""
        await self._check_name_free(body.name, exclude_id=profile_id)
        try:
            profile = await self.repository.rename_profile(profile_id, body.name)
        except IntegrityError as exc:
            raise _name_taken(body.name) from exc
        if profile is None:
            raise NotFoundError("Profile", profile_id)
        return ProfileSummaryResponse.model_validate(profile)

    async def save_tabs(self, profile_id: int, tabs: list[GraphTabRequest]) -> ProfileResponse:
        """Replace the profile's tabs. 422 on duplicate tab or graph ids."""
        check_tab_ids(tabs)
        profile = await self.repository.save_tabs(profile_id, [tab.model_dump() for tab in tabs])
        if profile is None:
            raise NotFoundError("Profile", profile_id)
        return ProfileResponse.model_validate(profile)

    async def delete_profile(self, profile_id: int) -> None:
        if not await self.repository.delete_profile(profile_id):
            raise NotFoundError("Profile", profile_id)

    async def _check_name_free(self, name: str, exclude_id: int | None = None) -> None:
        if await self.repository.name_taken(name, exclude_id):
            raise _name_taken(name)


def _name_taken(name: str) -> ConflictError:
    return ConflictError(f"A profile named '{name}' already exists")


def check_tab_ids(tabs: list[GraphTabRequest]) -> None:
    """422 on duplicate tab ids, or graph ids repeated anywhere in the list."""
    _check_unique("tab", [tab.id for tab in tabs])
    # The frontend finds graphs by id across all tabs, not just within one.
    _check_unique("graph", [graph.id for tab in tabs for graph in tab.graphs])


def _check_unique(kind: str, ids: list[str]) -> None:
    duplicates = sorted(id_ for id_, count in Counter(ids).items() if count > 1)
    if duplicates:
        raise InvalidParameterError(f"Duplicate {kind} ids: {', '.join(duplicates)}")

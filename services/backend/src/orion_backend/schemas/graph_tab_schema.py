"""The dashboard's graph tabs, in the frontend's `GraphTab` format (`graphViews.ts`)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_TABS = 50
MAX_GRAPHS_PER_TAB = 50


class GraphRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    channel: str = Field(min_length=1, max_length=200, description="Penelope `dataTypeName`.")


class GraphTabRequest(BaseModel):
    """One tab as saved. Strict, so a frontend bug can't write junk into the shared tabs."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=100, pattern=r"\S")
    # Strict int, not Literal[1, 2]: pydantic can't make a Literal strict, and a lax one
    # accepts `true` as 1.
    layout: int = Field(strict=True, ge=1, le=2, description="Graph columns.")
    graphs: list[GraphRequest] = Field(max_length=MAX_GRAPHS_PER_TAB)


class GraphResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str
    channel: str


class GraphTabResponse(BaseModel):
    """One tab as loaded. Lenient, so tabs saved before a schema change still load."""

    model_config = ConfigDict(extra="ignore")

    id: str
    name: str
    layout: Literal[1, 2]
    graphs: list[GraphResponse]


# --- Profiles: named graph tab setups ---------------------------------------------

PROFILE_NAME_MAX_LENGTH = 50


class ProfileNameRequest(BaseModel):
    """Body of `PATCH /graph-tab-profiles/{id}`."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(
        min_length=1,
        max_length=PROFILE_NAME_MAX_LENGTH,
        description=(
            "Profile name. Leading/trailing whitespace is trimmed. Unique across "
            "profiles, ignoring case."
        ),
        examples=["Henry"],
    )

    @field_validator("name")
    @classmethod
    def _trim(cls, name: str) -> str:
        name = name.strip()
        if not name:
            raise ValueError("Name can't be blank")
        return name


class ProfileCreateRequest(ProfileNameRequest):
    """Body of `POST /graph-tab-profiles`."""

    tabs: list[GraphTabRequest] = Field(max_length=MAX_TABS)


class ProfileSummaryResponse(BaseModel):
    """A profile without its tabs, for the profile list."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    updated_at: datetime


class ProfileResponse(ProfileSummaryResponse):
    """A profile with its tabs, in tab-bar order."""

    tabs: list[GraphTabResponse]


# --- Shares: frozen copies of a setup, for share links -----------------------------

# secrets.token_urlsafe's alphabet. Bounds what `?setup=` can send.
SHARE_ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"


class ShareResponse(BaseModel):
    """A shared setup: its id (the link's `?setup=`) and its tabs."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    tabs: list[GraphTabResponse]

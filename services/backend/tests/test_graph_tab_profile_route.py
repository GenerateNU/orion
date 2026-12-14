"""/graph-tab-profiles through the real routes and service. The repository is faked
over a dict, enforcing the same case-insensitive name uniqueness as the database
index, so nothing here touches a database."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from orion_backend.main import app
from orion_backend.routes.graph_tab_profile_route import get_graph_tab_profile_service
from orion_backend.services.graph_tab_profile_service import GraphTabProfileService

URL = "/api/v1/graph-tab-profiles"
NOW = datetime(2026, 12, 14, 12, 0, 0, tzinfo=UTC)


def tab(id_="a", name="Overview", layout=1, graphs=()):
    return {"id": id_, "name": name, "layout": layout, "graphs": list(graphs)}


def graph(id_="g1", channel="TPU/GPS/Location"):
    return {"id": id_, "channel": channel}


TABS = [
    tab("a", graphs=[graph("g1"), graph("g2", "BMS/Pack/SoC")]),
    tab("b", "Tab 2", layout=2),
]


class FakeProfileRepository:
    def __init__(self):
        self.profiles: dict[int, SimpleNamespace] = {}
        self.next_id = 1
        # Set to simulate losing a race: the name pre-check passes, the write then
        # hits the unique index.
        self.raise_on_write = False

    def _clash(self, name, exclude_id=None):
        return any(
            p.name.lower() == name.lower() for p in self.profiles.values() if p.id != exclude_id
        )

    async def list_profiles(self):
        return sorted(self.profiles.values(), key=lambda p: p.name.lower())

    async def get_profile(self, profile_id):
        return self.profiles.get(profile_id)

    async def name_taken(self, name, exclude_id=None):
        return self._clash(name, exclude_id)

    async def create_profile(self, name, tabs):
        if self.raise_on_write or self._clash(name):
            raise IntegrityError("INSERT ...", {}, Exception("uq_graph_tab_profiles_name_lower"))
        profile = SimpleNamespace(id=self.next_id, name=name, tabs=tabs, updated_at=NOW)
        self.profiles[profile.id] = profile
        self.next_id += 1
        return profile

    async def rename_profile(self, profile_id, name):
        if self.raise_on_write:
            raise IntegrityError("UPDATE ...", {}, Exception("uq_graph_tab_profiles_name_lower"))
        profile = self.profiles.get(profile_id)
        if profile is not None:
            profile.name = name
        return profile

    async def save_tabs(self, profile_id, tabs):
        profile = self.profiles.get(profile_id)
        if profile is not None:
            profile.tabs = tabs
        return profile

    async def delete_profile(self, profile_id):
        return self.profiles.pop(profile_id, None) is not None


@pytest.fixture
def repository():
    return FakeProfileRepository()


@pytest.fixture
def client(repository):
    def service():
        svc = GraphTabProfileService(MagicMock())
        svc.repository = repository
        return svc

    app.dependency_overrides[get_graph_tab_profile_service] = service
    yield TestClient(app)
    app.dependency_overrides.clear()


def create(client, name="Henry", tabs=TABS):
    return client.post(URL, json={"name": name, "tabs": tabs})


def test_list_with_no_profiles_is_empty(client):
    response = client.get(URL)
    assert response.status_code == 200
    assert response.json() == []


def test_create_returns_the_profile_with_trimmed_name(client):
    response = create(client, "  Henry ")
    assert response.status_code == 201
    body = response.json()
    assert body["id"] == 1
    assert body["name"] == "Henry"
    assert body["tabs"] == TABS


def test_get_returns_the_tabs_in_order(client):
    profile_id = create(client).json()["id"]
    response = client.get(f"{URL}/{profile_id}")
    assert response.status_code == 200
    assert response.json()["tabs"] == TABS


def test_list_is_sorted_by_name_and_has_no_tabs(client):
    create(client, "zed")
    create(client, "Alice")
    body = client.get(URL).json()
    assert [p["name"] for p in body] == ["Alice", "zed"]
    assert all(set(p) == {"id", "name", "updated_at"} for p in body)


def test_create_with_a_taken_name_ignoring_case_is_409(client):
    create(client, "Henry")
    response = create(client, "HENRY")
    assert response.status_code == 409
    assert "already exists" in response.json()["detail"]


def test_create_that_loses_a_name_race_is_409(client, repository):
    repository.raise_on_write = True
    assert create(client).status_code == 409


@pytest.mark.parametrize("name", ["", "   ", "x" * 51])
def test_create_with_a_bad_name_is_422(client, name):
    assert create(client, name).status_code == 422


@pytest.mark.parametrize(
    "tabs",
    [
        [tab("a"), tab("a", "Other")],
        [tab("a", graphs=[graph("g1")]), tab("b", graphs=[graph("g1")])],
    ],
    ids=["duplicate tab ids", "duplicate graph ids across tabs"],
)
def test_create_with_duplicate_ids_is_422(client, tabs):
    assert create(client, tabs=tabs).status_code == 422


def test_rename(client):
    profile_id = create(client).json()["id"]
    response = client.patch(f"{URL}/{profile_id}", json={"name": "Henry B"})
    assert response.status_code == 200
    assert response.json()["name"] == "Henry B"
    assert client.get(f"{URL}/{profile_id}").json()["name"] == "Henry B"


def test_rename_to_own_name_in_another_case_is_allowed(client):
    profile_id = create(client, "henry").json()["id"]
    response = client.patch(f"{URL}/{profile_id}", json={"name": "Henry"})
    assert response.status_code == 200
    assert response.json()["name"] == "Henry"


def test_rename_onto_another_profiles_name_is_409(client):
    create(client, "Alice")
    profile_id = create(client, "Henry").json()["id"]
    assert client.patch(f"{URL}/{profile_id}", json={"name": "alice"}).status_code == 409


def test_save_tabs_replaces_the_tabs(client):
    profile_id = create(client).json()["id"]
    second = [tab("c", "Only tab", graphs=[graph("g9")])]
    response = client.put(f"{URL}/{profile_id}/tabs", json=second)
    assert response.status_code == 200
    assert response.json()["tabs"] == second
    assert client.get(f"{URL}/{profile_id}").json()["tabs"] == second


def test_save_tabs_with_duplicate_ids_is_422(client):
    profile_id = create(client).json()["id"]
    response = client.put(f"{URL}/{profile_id}/tabs", json=[tab("a"), tab("a")])
    assert response.status_code == 422


def test_delete(client):
    profile_id = create(client).json()["id"]
    response = client.delete(f"{URL}/{profile_id}")
    assert response.status_code == 204
    assert client.get(f"{URL}/{profile_id}").status_code == 404
    assert client.get(URL).json() == []


def test_deleted_name_can_be_reused(client):
    profile_id = create(client).json()["id"]
    client.delete(f"{URL}/{profile_id}")
    assert create(client).status_code == 201


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "/99", None),
        ("patch", "/99", {"name": "x"}),
        ("put", "/99/tabs", TABS),
        ("delete", "/99", None),
    ],
)
def test_missing_profile_is_404(client, method, path, body):
    kwargs = {"json": body} if body is not None else {}
    assert client.request(method.upper(), URL + path, **kwargs).status_code == 404

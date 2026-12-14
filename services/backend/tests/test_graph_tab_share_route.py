"""/graph-tab-shares through the real routes and service, over an in-memory fake
repository, so nothing here touches a database."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from orion_backend.main import app
from orion_backend.routes.graph_tab_share_route import get_graph_tab_share_service
from orion_backend.services.graph_tab_share_service import GraphTabShareService

URL = "/api/v1/graph-tab-shares"

TABS = [
    {
        "id": "a",
        "name": "Overview",
        "layout": 1,
        "graphs": [{"id": "g1", "channel": "TPU/GPS/Location"}],
    },
    {"id": "b", "name": "Tab 2", "layout": 2, "graphs": []},
]


class FakeShareRepository:
    def __init__(self):
        self.shares: dict[str, SimpleNamespace] = {}

    async def create_share(self, share_id, tabs):
        share = SimpleNamespace(id=share_id, tabs=tabs)
        self.shares[share_id] = share
        return share

    async def get_share(self, share_id):
        return self.shares.get(share_id)


@pytest.fixture
def repository():
    return FakeShareRepository()


@pytest.fixture
def client(repository):
    def service():
        svc = GraphTabShareService(MagicMock())
        svc.repository = repository
        return svc

    app.dependency_overrides[get_graph_tab_share_service] = service
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_create_then_get_returns_the_same_tabs(client):
    response = client.post(URL, json=TABS)
    assert response.status_code == 201
    share_id = response.json()["id"]

    response = client.get(f"{URL}/{share_id}")
    assert response.status_code == 200
    assert response.json() == {"id": share_id, "tabs": TABS}


def test_each_share_gets_a_new_url_safe_id(client):
    first = client.post(URL, json=TABS).json()["id"]
    second = client.post(URL, json=TABS).json()["id"]
    assert first != second
    assert all(c.isalnum() or c in "-_" for c in first + second)


def test_create_with_duplicate_ids_is_422(client):
    assert client.post(URL, json=[TABS[0], TABS[0]]).status_code == 422


def test_missing_share_is_404(client):
    assert client.get(f"{URL}/nope").status_code == 404


def test_malformed_share_id_is_422(client):
    assert client.get(f"{URL}/bad.id").status_code == 422

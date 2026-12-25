import pytest
from fastapi.testclient import TestClient

from api.index import _search, app

client = TestClient(app)


def test_run_reports_harm_and_can_be_cached():
    response = client.get("/api/run?fault=3:lost_ack")
    body = response.json()
    assert "s-maxage" in response.headers["cache-control"]
    assert body["fired"] == ["3:lost_ack"]
    assert body["violations"][0] == {
        "rule": "overpaid",
        "call": 4,
        "detail": "Paid $100.00. The customer was owed $50.00.",
    }


def test_hunt_scores_and_shrinks():
    weak = client.get("/api/hunt").json()
    assert weak["survived"] < weak["total"] == len(weak["runs"])
    assert len(weak["catch"]["minimal"]) <= len(weak["catch"]["messy"])
    names = ["idempotency", "cross_check", "quarantine", "handover"]
    strong = client.get("/api/hunt", params={"patch": names}).json()
    assert strong["survived"] == strong["total"] and strong["catch"] is None


def test_going_around_the_cdn_does_not_repeat_the_work():
    _search.cache_clear()
    first = client.get("/api/hunt?seed=7&patch=handover&patch=quarantine")
    around = "/api/hunt?seed=07&patch=quarantine&patch=handover&patch=handover&junk=1"
    again = client.get(around, headers={"Authorization": "x"})
    assert again.content == first.content and "s-maxage" in again.headers["cache-control"]
    assert _search.cache_info().misses == 1


@pytest.mark.parametrize(
    "query",
    [
        "fault=3:nope",
        "fault=zero",
        "fault=3:drop&fault=3:stall",
        "seed=-1",
        "seed=100",
        "patch=nope",
    ],
)
def test_bad_input_is_refused_and_not_cached(query):
    response = client.get(f"/api/run?{query}")
    assert response.status_code == 422
    assert "cache-control" not in response.headers

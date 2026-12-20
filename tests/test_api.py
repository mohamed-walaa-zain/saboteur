import pytest
from fastapi.testclient import TestClient

from api.index import app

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


@pytest.mark.parametrize(
    "query",
    ["fault=3:nope", "fault=zero", "fault=3:drop&fault=3:stall", "seed=-1", "patch=nope"],
)
def test_bad_input_is_refused_and_not_cached(query):
    response = client.get(f"/api/run?{query}")
    assert response.status_code == 422
    assert "cache-control" not in response.headers

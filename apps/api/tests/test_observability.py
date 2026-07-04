"""Request-id propagation and structured error bodies (no DB needed)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from app.observability import REQUEST_ID_HEADER

client = TestClient(app)


def test_health_response_carries_a_request_id() -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.headers.get(REQUEST_ID_HEADER)


def test_supplied_request_id_is_echoed() -> None:
    resp = client.get("/health", headers={REQUEST_ID_HEADER: "abc-123"})
    assert resp.headers.get(REQUEST_ID_HEADER) == "abc-123"


def test_hostile_request_id_is_replaced() -> None:
    # A value with control characters / whitespace is not trusted for logs.
    resp = client.get("/health", headers={REQUEST_ID_HEADER: "bad id\nwith newline"})
    echoed = resp.headers.get(REQUEST_ID_HEADER)
    assert echoed and echoed != "bad id\nwith newline"


def test_error_body_includes_request_id_and_stable_code() -> None:
    resp = client.get("/me")  # no token → 401 with a stable code
    assert resp.status_code == 401
    body = resp.json()
    assert body["detail"]["code"] == "auth.missing_token"
    assert body["request_id"] == resp.headers.get(REQUEST_ID_HEADER)
    # The Bearer challenge header from the original exception is preserved.
    assert resp.headers.get("WWW-Authenticate") == "Bearer"

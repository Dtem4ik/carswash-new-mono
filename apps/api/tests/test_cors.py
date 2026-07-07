"""CORS allow-list behaviour.

The app builds its CORS middleware from ``settings.cors_allow_origins`` at import
time. With no ``CORS_ORIGINS`` set (as in CI) the default localhost allow-list
applies: a listed origin is reflected back, a foreign origin is not — proving the
permissive ``*`` default is gone. No database is required.
"""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_allowed_origin_is_reflected() -> None:
    """A dev origin from the default allow-list gets an ACAO header."""
    origin = "http://localhost:3000"
    response = client.get("/health", headers={"Origin": origin})

    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == origin


def test_foreign_origin_is_refused() -> None:
    """An unlisted origin gets no ACAO header, so the browser blocks the read."""
    response = client.get("/health", headers={"Origin": "https://evil.example"})

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_preflight_from_allowed_origin_succeeds() -> None:
    """An OPTIONS preflight from a listed origin is approved for the API's verbs."""
    origin = "http://127.0.0.1:3000"
    response = client.options(
        "/orders",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,x-car-wash-id",
        },
    )

    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == origin

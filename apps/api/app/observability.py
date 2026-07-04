"""Operational hardening: request ids, structured access logs, error bodies.

A single ASGI middleware assigns every request a **request id** (a caller-
supplied ``X-Request-Id`` is honored if it looks sane, otherwise one is
generated), stashes it on ``request.state``, echoes it back in the
``X-Request-Id`` response header, and emits one structured access-log line per
request: ``request_id``, ``method``, ``path``, ``status``, ``duration_ms``, and
the client host. Request/response **bodies, headers, and query strings are never
logged** — they can carry bearer tokens and PII; the path (without query) is
enough to correlate with a request id.

Two exception handlers make the request id available to support when something
goes wrong: they add ``request_id`` to the JSON error body (alongside the
existing stable ``detail.code``) for both ``HTTPException`` and unhandled 500s,
and log the unhandled case with a stack trace under the same id.
"""

from __future__ import annotations

import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

REQUEST_ID_HEADER = "X-Request-Id"
_access_logger = logging.getLogger("carswash.access")
_error_logger = logging.getLogger("carswash.error")

# Accept only a conservative id shape from callers so a hostile client can't
# inject newlines / huge values into our logs; otherwise mint our own.
_SANE_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{1,128}$")


def _resolve_request_id(request: Request) -> str:
    supplied = request.headers.get(REQUEST_ID_HEADER)
    if supplied and _SANE_REQUEST_ID.match(supplied):
        return supplied
    return uuid.uuid4().hex


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Assign a request id, time the request, and emit a structured access log."""

    async def dispatch(
        self, request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = _resolve_request_id(request)
        request.state.request_id = request_id
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            # Duration is still useful for a failed request; the 500 body/id is
            # produced by the unhandled-exception handler below.
            duration_ms = (time.perf_counter() - start) * 1000
            _log_access(request, 500, duration_ms, request_id)
            raise
        duration_ms = (time.perf_counter() - start) * 1000
        response.headers[REQUEST_ID_HEADER] = request_id
        _log_access(request, response.status_code, duration_ms, request_id)
        return response


def _log_access(request: Request, status: int, duration_ms: float, request_id: str) -> None:
    client = request.client.host if request.client else "-"
    _access_logger.info(
        "request_id=%s method=%s path=%s status=%s duration_ms=%.1f client=%s",
        request_id,
        request.method,
        request.url.path,  # path only — never the query string (may hold tokens)
        status,
        duration_ms,
        client,
    )


def _request_id(request: Request) -> str | None:
    return getattr(request.state, "request_id", None)


async def _http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    """Preserve the stable ``detail`` body + any headers, add ``request_id``."""
    body: dict[str, object] = {"detail": exc.detail}
    request_id = _request_id(request)
    if request_id is not None:
        body["request_id"] = request_id
    return JSONResponse(body, status_code=exc.status_code, headers=exc.headers)


async def _unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Never leak internals: a stable code + the request id, logged with a trace."""
    request_id = _request_id(request)
    _error_logger.exception("request_id=%s unhandled_error path=%s", request_id, request.url.path)
    body: dict[str, object] = {"detail": {"code": "internal_error"}}
    if request_id is not None:
        body["request_id"] = request_id
    return JSONResponse(body, status_code=500)


def configure_logging() -> None:
    """Attach a plain single-line handler to the app loggers (idempotent)."""
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)s %(name)s %(message)s"))
    for logger in (_access_logger, _error_logger):
        if not logger.handlers:
            logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False


def install_observability(app: FastAPI) -> None:
    """Wire the middleware + error handlers into ``app``."""
    configure_logging()
    app.add_middleware(RequestContextMiddleware)
    app.add_exception_handler(StarletteHTTPException, _http_exception_handler)  # type: ignore[arg-type]
    app.add_exception_handler(Exception, _unhandled_exception_handler)

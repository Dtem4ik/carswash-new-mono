"""Simple in-memory rate limiting for auth-sensitive endpoints.

A fixed-window counter kept in process memory. This is a per-instance safety
valve for the auth-sensitive endpoints (today: member invite, which provisions
Supabase auth users) — it blunts accidental loops and trivial abuse without any
external dependency. It is deliberately modest and NOT a substitute for
platform-level protection: real, cross-instance rate limiting and DDoS
mitigation arrive with the deploy phase (Phase 7, edge/WAF). Because state lives
in one process, limits are enforced per running instance, not globally.

Limits are env-tunable (``RATE_LIMIT_INVITE_MAX`` /
``RATE_LIMIT_INVITE_WINDOW_SECONDS``). Exceeding a limit yields ``429`` with the
stable code ``rate_limited`` and a ``Retry-After`` header.
"""

from __future__ import annotations

import time

from fastapi import HTTPException, Request, status

from app.config import settings


class InMemoryRateLimiter:
    """Fixed-window request counter keyed by an arbitrary string (e.g. client ip)."""

    def __init__(self, max_requests: int, window_seconds: int) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        # key -> (window_start_monotonic, count)
        self._hits: dict[str, tuple[float, int]] = {}

    def allow(self, key: str, *, now: float | None = None) -> bool:
        """Record a hit for ``key``; return False if it exceeds the window limit."""
        current = time.monotonic() if now is None else now
        window_start, count = self._hits.get(key, (current, 0))
        if current - window_start >= self.window_seconds:
            window_start, count = current, 0
        count += 1
        self._hits[key] = (window_start, count)
        return count <= self.max_requests

    def reset(self) -> None:
        """Clear all counters (used by tests)."""
        self._hits.clear()


invite_limiter = InMemoryRateLimiter(
    settings.rate_limit_invite_max, settings.rate_limit_invite_window_seconds
)


def _client_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def rate_limit_invite(request: Request) -> None:
    """Dependency guarding the member-invite endpoint; 429 when the window is full."""
    if not invite_limiter.allow(_client_key(request)):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "rate_limited"},
            headers={"Retry-After": str(invite_limiter.window_seconds)},
        )

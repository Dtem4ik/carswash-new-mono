"""FastAPI application entrypoint.

OpenAPI is enabled by default: the schema is served at ``/openapi.json`` and
the interactive docs at ``/docs``. The API returns canonical data and stable
codes only — never localized prose (see ARCHITECTURE.md §8). The OpenAPI schema
is the single source of truth for the web's generated client (packages/shared).
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import boxes, catalog, lookup, me, members, orders, pricing, shifts, stats
from app.config import settings
from app.deps import dispose_engine, init_engine
from app.observability import install_observability


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Warm the DB pool once at startup and reuse it across requests; dispose on
    shutdown. Skipped when no database is configured (CI / OpenAPI export)."""
    if settings.postgres_url or settings.postgres_url_non_pooling:
        init_engine()
    try:
        yield
    finally:
        await dispose_engine()


app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)

# Request ids, structured access logs, and request-id-tagged error bodies.
install_observability(app)

# The web calls the API cross-origin with a Bearer token + X-Car-Wash-Id header.
# Authentication rides in the Authorization header, not cookies, so no ambient
# credentials cross the origin — allow_credentials stays False and a hostile
# origin cannot ride a user's session. The allow-list is env-driven
# (CORS_ORIGINS); a single "*" restores the permissive dev behaviour.
_cors_origins = settings.cors_allow_origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(me.router)
app.include_router(catalog.router)
app.include_router(pricing.router)
app.include_router(boxes.router)
app.include_router(lookup.router)
app.include_router(shifts.router)
app.include_router(orders.router)
app.include_router(members.router)
app.include_router(stats.router)


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness probe used by deploys and uptime checks."""
    return {"status": "ok"}

"""Pytest bootstrap for the API test database.

Two modes, selected purely by environment:

* **Local ephemeral Postgres** — set ``TEST_DATABASE_URL`` (see
  ``docker-compose.test.yml`` or a native Postgres). This module points every
  DB-backed suite at that single plaintext endpoint, applies the Supabase shims
  the migrations assume, runs ``alembic upgrade head``, and seeds reference +
  demo data — all once per session. The whole suite then runs locally in
  seconds instead of minutes against the live Frankfurt pooler, and needs no
  Supabase secrets, so it runs in CI on every PR.

* **Live Supabase** — the historical path: ``POSTGRES_URL`` /
  ``POSTGRES_URL_NON_POOLING`` (+ ``SUPABASE_JWT_SECRET``) point at the shared
  dev database. No bootstrap runs; suites connect over SSL and roll back.

With neither configured, the DB suites skip (as before).

Shims applied in local mode (documented so the difference from a real Supabase
project is explicit):

* an ``auth`` schema with a minimal ``auth.users(id, email)`` table — the FK
  target for ``profiles``/``memberships``/``orders`` and the source of member
  emails; the 0018 trigger backfills ``profiles``;
* an ``auth.uid()`` stub reading ``sub`` from ``request.jwt.claims`` (what
  Supabase's does), so RLS policies resolve the current user;
* the ``anon`` / ``authenticated`` / ``service_role`` roles the GRANTs and RLS
  policies reference (``authenticated`` is the role the cross-tenant denial test
  drops into).

The ``supabase_realtime`` publication is created by migration 0019 itself, so it
needs no shim.
"""

from __future__ import annotations

import time
from collections.abc import Iterator

import pytest
import sqlalchemy as sa

from app.config import settings
from app.db import is_local_url, sync_dsn

# A stable HS256 secret for signing test tokens when running against a local DB
# (the live path uses the project's real SUPABASE_JWT_SECRET). Not a credential
# for any real system.
_LOCAL_JWT_SECRET = "carswash-local-test-secret"  # noqa: S105


# --- mode selection (must happen at import, before test modules are collected) ---
#
# Test modules compute their skip conditions from ``settings`` at import time, so
# the local overrides have to be applied here, at conftest import, which pytest
# runs before collecting any test module.
_LOCAL_MODE = bool(settings.test_database_url)
if _LOCAL_MODE:
    url = settings.test_database_url
    settings.postgres_url = url
    settings.postgres_url_non_pooling = url
    if not settings.supabase_jwt_secret:
        settings.supabase_jwt_secret = _LOCAL_JWT_SECRET


# --- shims the migrations assume a Supabase project already provides ------------

_SHIMS = """
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
    END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text UNIQUE
);

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT nullif(
        current_setting('request.jwt.claims', true)::jsonb ->> 'sub', ''
    )::uuid;
$$;

GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
"""


def _wait_for_db(engine: sa.Engine, *, attempts: int = 30, delay: float = 1.0) -> None:
    """Block until the database accepts a connection (container/service warm-up)."""
    last: Exception | None = None
    for _ in range(attempts):
        try:
            with engine.connect() as conn:
                conn.execute(sa.text("SELECT 1"))
            return
        except Exception as exc:  # noqa: BLE001 — retry any connection error
            last = exc
            time.sleep(delay)
    raise RuntimeError(f"test database never became ready: {last}")


def _bootstrap() -> None:
    """Apply shims, migrate to head, and seed — idempotently — once per session."""
    dsn = sync_dsn(settings.postgres_url_non_pooling or "")
    engine = sa.create_engine(dsn, future=True)
    _wait_for_db(engine)
    with engine.begin() as conn:
        conn.execute(sa.text(_SHIMS))
    engine.dispose()

    # Migrate with Alembic (same env.py the live database uses; it now reads the
    # local DSN via app.db.sync_dsn).
    from alembic import command
    from alembic.config import Config

    command.upgrade(Config("alembic.ini"), "head")

    # Reference data + offline demo users (owner/manager/washer) so the
    # auth-scoped suites have accounts to sign tokens for.
    from scripts import seed as seed_mod

    seed_engine = sa.create_engine(dsn, future=True)
    with seed_engine.begin() as conn:
        for table, rows in seed_mod.build_rows().items():
            seed_mod._upsert(conn, table, rows)
    seed_mod.seed_demo_users_local(seed_engine)
    seed_engine.dispose()


@pytest.fixture(scope="session", autouse=True)
def _local_test_database() -> Iterator[None]:
    """Provision the local ephemeral database before any test runs (local mode
    only). A no-op against the live Supabase database or when no DB is set."""
    if _LOCAL_MODE and is_local_url(settings.postgres_url_non_pooling or ""):
        _bootstrap()
    yield

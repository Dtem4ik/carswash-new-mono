"""Application configuration sourced from the environment (pydantic-settings).

No secrets live in code. Real values come from the environment or a local
``.env`` file (git-ignored); see ``.env.example`` for the expected keys.

Database connection strings use the exact names Supabase/Vercel provide:
``POSTGRES_URL`` (Supavisor transaction pooler — runtime) and
``POSTGRES_URL_NON_POOLING`` (direct, port 5432 — Alembic DDL).
"""

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration loaded from environment variables / ``.env``."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "CarsWash API"
    env: str = "development"

    # CORS allow-list. The web calls the API cross-origin with a Bearer token +
    # X-Car-Wash-Id header (no cookies / ambient credentials). In production the
    # allow-list is set from the environment (CORS_ORIGINS, comma-separated) to
    # the known web origins (production + preview). The defaults below keep local
    # development working out of the box. Accepts a comma-separated string or a
    # JSON list; a single "*" disables the allow-list (dev escape hatch).
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Optional regex matching dynamic origins (e.g. Vercel preview deployments,
    # whose hostnames carry a per-deploy hash and can't be enumerated). Applied
    # by Starlette in addition to the static allow-list above.
    cors_origin_regex: str | None = None

    @property
    def cors_allow_origins(self) -> list[str]:
        """Parse ``cors_origins`` into a de-duplicated, order-preserving list."""
        raw = (self.cors_origins or "").strip()
        if not raw:
            return []
        parts = [p.strip() for p in raw.split(",")]
        seen: dict[str, None] = {}
        for p in parts:
            if p:
                seen.setdefault(p, None)
        return list(seen)

    # Database. Optional so the app (and CI) can import settings without a DB;
    # consumers that need a connection assert presence at use time.
    postgres_url: str | None = None
    postgres_url_non_pooling: str | None = None

    # Local ephemeral test database (docker-compose.test.yml / a native Postgres).
    # When set, the pytest bootstrap points every DB suite at this single
    # plaintext endpoint (no SSL), applies the Supabase shims, runs the
    # migrations + seed, and runs the whole suite locally — instead of the live
    # Frankfurt Supabase pooler. See tests/conftest.py and docs/ai/phase-6a.
    test_database_url: str | None = None

    # Runtime connection strategy (see app/db.py):
    # - "warm" (default): a long-lived, kept-warm pool over the direct/session
    #   connection, with prepared statements enabled. Best for a persistent
    #   server and for Vercel Fluid Compute, where instances stay warm and reuse
    #   the pool across invocations.
    # - "serverless": the Supavisor transaction pooler with NullPool and
    #   prepared statements disabled, for short-lived stateless invocations.
    db_pool_mode: str = "warm"

    # Supabase project URL — used to derive the JWKS endpoint and admin API base.
    # Accepts the SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL env name.
    supabase_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"),
    )

    # Supabase auth secrets (used from Phase 2 onward; never exposed to the web).
    # HS256 JWT secret (fallback when the project signs symmetrically).
    supabase_jwt_secret: str | None = None
    # Service-role key — server-side only; used by the seed admin API.
    supabase_service_role_key: str | None = None

    # Expected audience claim on Supabase-issued access tokens.
    supabase_jwt_audience: str = "authenticated"

    # In-memory rate limit for auth-sensitive endpoints (member invite). Modest
    # per-instance defaults, env-tunable; platform-level (edge/WAF) limiting
    # arrives with the deploy phase (Phase 7). See app/rate_limit.py.
    rate_limit_invite_max: int = 10
    rate_limit_invite_window_seconds: int = 60


settings = Settings()

# CarsWash API

FastAPI backend for CarsWash. Managed with [uv](https://docs.astral.sh/uv/).

## Develop

```bash
uv sync                                   # install deps into .venv
uv run uvicorn app.main:app --reload      # http://127.0.0.1:8000
uv run pytest                             # tests
```

- Health check: `GET /health` → `{"status": "ok"}`
- OpenAPI docs: `/docs` · schema: `/openapi.json`

Configuration comes from the environment / `.env` (see `.env.example`).

## Tests

The suite runs against a **local ephemeral Postgres** when `TEST_DATABASE_URL`
is set — fast (~15s) and needs no Supabase secrets, so it also runs in CI on
every PR:

```bash
docker compose -f docker-compose.test.yml up -d
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:55432/carswash_test \
  uv run pytest
docker compose -f docker-compose.test.yml down
```

`tests/conftest.py` applies the Supabase shims the migrations assume (an `auth`
schema + `auth.users`, `auth.uid()`, and the `anon`/`authenticated`/`service_role`
roles), runs `alembic upgrade head`, and seeds — once per session. Without
`TEST_DATABASE_URL`, the suite falls back to the live Supabase database from
`.env` (over SSL); with no DB configured, the DB suites skip. Each observability
response carries an `X-Request-Id`; request ids also appear in error bodies.

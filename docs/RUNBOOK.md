# Deployment runbook

Operational guide for the CarsWash production deployment (Phase 7). Covers the
topology, environment, the deploy pipeline, migrations, smoke tests, and
rollback. Keep it current when the infrastructure changes.

## Topology

| Component | Host | URL | Region |
|-----------|------|-----|--------|
| Web (Next 16) | Vercel · `carswash-web` | https://carswash-web.vercel.app | `fra1` |
| API (FastAPI) | Vercel · `carswash-api` | https://carswash-api.vercel.app | `fra1` |
| Postgres + Auth + Realtime | Supabase | `skuznmglbuczmiyhhpfe.supabase.co` | Frankfurt |

Both Vercel projects live in the **`dtem4iks-projects`** team and **auto-deploy
from `main`**. Both are pinned to **`fra1`** (`apps/*/vercel.json`), co-located
with the Supabase database in Frankfurt to avoid cross-region latency. The API
runs on **Fluid Compute** (`"fluid": true`) so a warm instance reuses the
connection pool built once in the FastAPI lifespan handler.

## Environment variables

Set in the Vercel dashboard per project (Production + Preview). Never commit
values; `apps/api/.env` and `apps/web/.env.local` are git-ignored.

**Web (`carswash-web`)** — public, inlined into the browser bundle at build:
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase anon (publishable) key.
- `NEXT_PUBLIC_API_URL` — `https://carswash-api.vercel.app`.

The web CSP `connect-src` is derived at build time from `NEXT_PUBLIC_SUPABASE_URL`
+ `NEXT_PUBLIC_API_URL` (see `apps/web/next.config.ts`); a wrong value shows up
as a blocked request in the browser console.

**API (`carswash-api`)** — server-only (never exposed to the web):
- `POSTGRES_URL` — Supavisor pooled DSN (runtime, `serverless` pool mode).
- `POSTGRES_URL_NON_POOLING` — direct DSN (Alembic DDL; `warm` pool mode).
- `SUPABASE_URL`, `SUPABASE_JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`.
- `DB_POOL_MODE` — **`warm`** in production. Warm keeps a long-lived pool over
  the direct/session connection with prepared statements, which is what Fluid
  Compute wants (warm instances reuse the pool across invocations). Use
  `serverless` (Supavisor transaction pooler + NullPool) only for short-lived
  stateless invocations.
- `CORS_ORIGINS` — comma-separated allow-list:
  `https://carswash-web.vercel.app,http://localhost:3000,http://127.0.0.1:3000`.
- `CORS_ORIGIN_REGEX` — matches Vercel preview origins:
  `^https://carswash-[a-z0-9-]+-dtem4iks-projects\.vercel\.app$`.

Authentication rides in the `Authorization` bearer header (no cookies), so CORS
runs with `allow_credentials=False` — a hostile origin cannot ride a session.

**GitHub Actions secret (owner sets):**
- `PROD_POSTGRES_URL_NON_POOLING` — the production **direct** DSN used by the
  migrations job. Absent it, the migrate job green-skips (see below).

## Deploy pipeline

On merge to `main`:

1. **`.github/workflows/migrate.yml`** runs `alembic upgrade head` against
   `PROD_POSTGRES_URL_NON_POOLING`. Serialized via `concurrency: migrate-main`
   (never two at once, never cancelled mid-flight). Green-skips if the secret is
   unset. Migrations are authored **expand-first** (backward-compatible), so the
   currently-running build keeps working while the schema advances.
2. **Vercel** auto-deploys both projects from the same commit. Because
   migrations are expand-first, the migrate job and the build can overlap safely;
   for a breaking (contract) migration, let the migrate job finish before
   promoting the build (see below).
3. **`.github/workflows/ci.yml`** (`web`/`api`/`e2e`) runs on pull requests only,
   and is the merge gate — it does not run on push.

### Applying migrations manually

From `apps/api`, with the production direct DSN exported (never the pooler for
DDL):

```bash
POSTGRES_URL_NON_POOLING='<direct DSN>' uv run alembic upgrade head
POSTGRES_URL_NON_POOLING='<direct DSN>' uv run alembic current   # verify at head
```

## Smoke test (post-deploy)

```bash
API=https://carswash-api.vercel.app
curl -s -D - "$API/health"        # 200 {"status":"ok"}; x-vercel-id shows fra1
curl -s -o /dev/null -w '%{http_code}\n' "$API/orders"   # 401 (no token)
```

Full scripted journey (sign in → open shift → order → payment → close → close
shift with reconciliation → stats) against production: see the Phase 7 report /
`git log` for `feat/phase-7-deploy`. The demo manager
(`manager@carswash-demo.com`) authenticates via Supabase password grant; the API
is then called with the bearer token + `X-Car-Wash-Id`.

CORS check:

```bash
# Allowed (web origin) → reflects Access-Control-Allow-Origin:
curl -s -D - -o /dev/null -X OPTIONS "$API/orders" \
  -H 'Origin: https://carswash-web.vercel.app' \
  -H 'Access-Control-Request-Method: POST' | grep -i access-control-allow-origin
# Foreign origin → 400, no Access-Control-Allow-Origin header:
curl -s -D - -o /dev/null -X OPTIONS "$API/orders" \
  -H 'Origin: https://evil.example' \
  -H 'Access-Control-Request-Method: POST' | grep -iE 'HTTP/|access-control-allow-origin'
```

## Rollback

### Application (Vercel instant rollback)

Vercel keeps every prior deployment. To revert a bad release **without a
rebuild**, promote the last-known-good deployment:

```bash
vercel rollback <previous-deployment-url> --scope dtem4iks-projects   # per project
# or: Vercel dashboard → project → Deployments → ⋯ → "Promote to Production"
```

Roll back **web and api together** if the bad change spans both. A pure
front-end revert can be web-only.

### Database (Alembic downgrade)

Every migration ships a working `downgrade`. Only downgrade when a migration is
the cause and it is **safe** (a downgrade that drops a column is destructive —
prefer rolling forward with a fix):

```bash
POSTGRES_URL_NON_POOLING='<direct DSN>' uv run alembic downgrade -1     # one step
POSTGRES_URL_NON_POOLING='<direct DSN>' uv run alembic downgrade <rev>  # to a revision
```

Order of operations for a breaking change gone wrong: **roll back the app first**
(instant, non-destructive), confirm the older app is healthy against the current
schema, then decide whether a DB downgrade is actually needed. Because
migrations are expand-first, the previous app version is normally
forward-compatible with the newer schema, so an app-only rollback is usually
enough.

## Deployment Protection

- **Production is public** for both apps (required — the operator app and its
  API must be reachable by end users and uptime checks).
- **Recommended:** re-enable Vercel Deployment Protection (Standard Protection /
  password) for **Preview** deployments so pre-release builds are not publicly
  crawlable. This does not affect production. Configure per project under
  Settings → Deployment Protection.

## Platform hardening (follow-ups)

- Edge/WAF **rate limiting** in front of the API function (Phase 6b deferred item
  D1) — belongs at the Vercel edge, not app memory.
- Nonce-based strict CSP `script-src` (D2) — requires per-request nonce
  injection in the Next proxy.

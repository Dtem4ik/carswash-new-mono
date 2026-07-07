# CarsWash

Multi-tenant SaaS for managing car-wash networks: a live boxes board, order
intake with queue, shifts, role-based access, per-car-type pricing, and
cross-location analytics for network owners.

> A 2026 rebuild of an older Nuxt 2 / Express / MySQL product. We keep the
> domain concept and rebuild on a modern, locale-agnostic, type-safe stack.

**Status:** 🚀 **Deployed — MVP shipped (Phases 0–7).** Live in production on
Vercel (`fra1`) + Supabase (Frankfurt):
[web](https://carswash-web.vercel.app) · [api](https://carswash-api.vercel.app).
Phase 7 wired the production deploy end-to-end: env across environments, the web
functions pinned to `fra1`, an env-driven **CORS allow-list**, a **migrations
job** that runs `alembic upgrade head` on push to `main` before the deploys land,
and a [deployment runbook + rollback procedure](docs/RUNBOOK.md). The full
sign-in → shift → order → payment → close → reconciliation → stats journey was
validated against production.

The operator MVP was completed through **Phase 6** (6a + 6b hardening) — the
full operator-facing app (frontend + backend) is shipped: live board, order
lifecycle, shifts & till, catalog/pricing admin, staff & roles, and the
**statistics dashboard** (per-wash analytics plus the owner's cross-wash network
rollup). Phase 6a added a local ephemeral test database (the full API suite runs
in CI on every PR in ~15s instead of minutes against the live pooler), full RLS
coverage on every tenant table with an automated cross-tenant denial test,
structured logging + request IDs, and rate limiting on auth-sensitive endpoints.
Phase 6b added **Playwright e2e** for the core operator journey against the real
stack (a separate, secret-gated CI job), an **accessibility pass**
(`@axe-core/playwright`, zero serious/critical on core screens in both themes),
**web security headers** (CSP-lite + framing/nosniff/referrer/permissions/HSTS),
dependency audits, and a full **security review**
([docs/ai/phase-6b-security-review.md](docs/ai/phase-6b-security-review.md)).
**Phase 7** then shipped the production deploy (above). See
[docs/ROADMAP.md](docs/ROADMAP.md) and the [runbook](docs/RUNBOOK.md).

## Highlights

- **Three-level tenancy:** organization (network) → car washes (locations) →
  users with org- or location-scoped roles. Owners roll up across all their car
  washes; locations stay operationally isolated. Enforced in the app layer on
  every operational query, and by Postgres RLS on every tenant table (defense in
  depth) — the API connects as owner and bypasses RLS, so RLS guards the
  realtime/direct client path.
- **Locale / currency / timezone independent.** Full i18n (next-intl, `en`/`ru`/
  `kk`), light/dark themes, currency set **per car wash** (org holds the default
  a new wash inherits), timestamps in UTC displayed per car-wash timezone. Money
  is always integer minor units + ISO currency code — never a float.
- **Type-safe contract.** FastAPI OpenAPI is the source of truth; the web client
  is generated into `packages/shared`, never hand-written.
- **Realtime board** via Supabase Realtime, gated by Postgres RLS, with
  optimistic UI that reconciles against the authoritative server rows.

## What ships today (operator MVP)

- **Live boxes board** — Supabase Realtime on `orders`/`boxes`, optimistic
  create/close/cancel/payment that patches the TanStack Query cache by id and
  reconciles (no flicker, no doubles), washer chips, queue display.
- **Plate-first order intake** — a single flow that starts from the license
  plate, autofills client + car from a plate lookup, and needs only a car type
  for a walk-in; live server-computed price preview; optional box preselect when
  started from a board card.
- **Orders list & detail** — paginated, filtered list; detail with the money
  breakdown (subtotal / discount / total), payments, close and cancel actions.
- **Shift control** — open/close with till reconciliation (opening float →
  counted cash → expected + variance) and cash movements (expense / payout /
  collection / deposit).
- **Admin** — services, packages, car types, the per-car-type **price matrix**,
  and boxes, all with archive → restore; **staff & roles** with invite, role
  change, and removal (managers manage only washers at their own car wash).
- **Statistics dashboard** — date-range presets (today / yesterday / 7 / 30 /
  month) + custom range in the car-wash timezone; tiles (revenue, orders, cars,
  avg ticket, cash/cashless, avg duration) and themed Recharts (revenue+orders
  timeseries, payment-method split, top services, by-washer, weekday × hour load
  heatmap). Owners also get a **network rollup** — a per-wash comparison with
  totals **grouped by currency** (never summed across currencies). Managers see
  only their own wash; washers have no access.
- **License plate component** — country-aware, with a Kazakhstan format and a
  generic fallback, rendered on the board, orders, detail, and intake.
- **Cross-cutting UX** — i18n `en`/`ru`/`kk`, light/dark theme, a collapsible
  sidebar shell, and a consistent error dialog that maps stable backend error
  codes to localized messages and actions.

## Stack

- **Web:** Next 16 (App Router, TS), Tailwind v4 + shadcn/ui, TanStack Query,
  React Hook Form + Zod, next-intl.
- **API:** Python 3.13+, FastAPI, SQLAlchemy 2.0 (async) + Alembic, Pydantic v2.
- **Data:** Supabase Postgres (Auth + Realtime + RLS).
- **Tooling:** mise, pnpm workspaces, uv, Biome, Ruff + mypy, Lefthook,
  commitlint, GitHub Actions.

## Repository layout

```
apps/
  web/        # Next 16 frontend
  api/        # FastAPI backend
  # mobile/   # Expo washer app      (post-MVP)
  # ml/       # FastAPI + CV (ANPR)  (post-MVP)
packages/
  shared/     # generated API types + shared constants
docs/         # architecture, roadmap, conventions
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system design, data model, tenancy, i18n.
- [docs/ROADMAP.md](docs/ROADMAP.md) — the phased plan and what has shipped.
- [docs/CONVENTIONS.md](docs/CONVENTIONS.md) — git, commits, code style, AI execution protocol.
- [docs/DB.md](docs/DB.md) — the canonical schema reference (models + migrations).
- [docs/UI.md](docs/UI.md) — the binding UI/UX design-system standard.

## Getting started

### Prerequisites

Install [mise](https://mise.jdx.dev/), which pins and provisions every tool
(Node 24, pnpm 11, Python 3.13, uv) from `mise.toml`:

```bash
curl https://mise.run | sh        # one-time mise install
mise install                      # provision Node, pnpm, Python, uv
```

### Install dependencies

```bash
pnpm install                      # JS workspace (web, shared) + git hooks
uv sync --directory apps/api      # Python deps for the API
```

### Run the apps

```bash
pnpm dev:web                      # Next.js → http://localhost:3000
pnpm dev:api                      # FastAPI → http://127.0.0.1:8000
```

- API health check: `GET /health` → `{"status": "ok"}`
- API docs (Swagger): http://127.0.0.1:8000/docs

Copy the env templates before configuring real services:

```bash
cp apps/web/.env.example apps/web/.env.local
cp apps/api/.env.example apps/api/.env
```

### Quality gate

Lefthook runs Biome and Ruff on staged files at commit time; commitlint
enforces Conventional Commits. To run the full gate manually:

```bash
pnpm lint                         # Biome (web + shared)
pnpm typecheck                    # tsc --noEmit (web + shared)
pnpm build:web                    # next build
pnpm test:web                     # vitest (web logic/util)
pnpm lint:api                     # ruff check
pnpm format:api:check             # ruff format --check
pnpm typecheck:api                # mypy (strict)
pnpm test:api                     # pytest
```

### End-to-end (Playwright)

The core operator journey (login → open shift → walk-in order → payment → close
→ reconciliation) is covered by Playwright against the **real** stack (a local
API + the built web app, both talking to the live Supabase project), plus
accessibility checks (`@axe-core/playwright`) on the core screens in both themes.

```bash
pnpm --filter web e2e             # boots the API + web, runs chromium specs
E2E_WEB_DEV=1 pnpm --filter web e2e   # faster inner loop with `next dev`
```

It is **gated** on the Supabase env (`apps/web/.env.local`) and the demo
credentials being present — absent them (or in CI without secrets) it skips
cleanly. In CI it runs as a separate, secret-gated `e2e` job; the `web`/`api`
jobs are unaffected. See the [security review](docs/ai/phase-6b-security-review.md).

## Deployment

Deployed on Vercel for both apps and Supabase (Frankfurt) for Postgres + Auth +
Realtime:

- **Web:** https://carswash-web.vercel.app
- **API:** https://carswash-api.vercel.app (`/health`, `/docs`)

Both Vercel projects auto-deploy from `main` and are pinned to **`fra1`** next to
the database (`apps/*/vercel.json`); the API runs on **Fluid Compute** so a warm
instance reuses the connection pool built in the FastAPI lifespan handler. A
push-to-`main` GitHub Actions job runs `alembic upgrade head` against the
production database before the deploys land. The API CORS allow-list and the DB
pool mode are env-driven. Full operational detail — environment variables, the
deploy pipeline, smoke tests, and the rollback procedure (Vercel instant
rollback + Alembic downgrade) — is in the **[deployment runbook](docs/RUNBOOK.md)**.

## Conventions

All code, commits, and docs are in English and follow
[Conventional Commits](https://www.conventionalcommits.org/). See
[docs/CONVENTIONS.md](docs/CONVENTIONS.md).

## License

Proprietary — all rights reserved (subject to change).

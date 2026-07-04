# Architecture

> Status: living document. Reconciled with the shipped operator MVP (Phases
> 0–4d, migrations `0001`–`0020`).
> Audience: humans and AI agents building this system. Read this before writing code.

CarsWash is a multi-tenant SaaS for managing car-wash networks. It is the
2026 re-imagining of an older product (Nuxt 2 + Express + MySQL). We keep the
**domain concept** (boxes, orders, queue, shifts, washers, pricing) and rebuild
everything else on a modern, locale-agnostic, type-safe stack.

---

## 1. Core principles

These are non-negotiable. Every phase must respect them.

1. **Locale / currency / timezone independence.** The system is not bound to any
   country, language, or timezone. See §8.
2. **Canonical data in, localized data out.** The backend stores and returns
   canonical values (UTC timestamps, minor-unit integer money + ISO currency
   code, stable enum/error codes). Human-facing text is localized only at the
   presentation edge (web/mobile).
3. **Tenant isolation by construction.** Operational data of one car wash never
   leaks into another. Enforced in the app layer (FastAPI) and, for client-side
   realtime reads, by Postgres RLS. See §3 and §6.
4. **One source of truth for types.** The FastAPI OpenAPI schema is the contract.
   The web/mobile TypeScript clients are generated from it — never hand-written.
5. **Money is never a float.** Integer minor units + currency code. Always.
6. **Time is always UTC in storage.** Displayed in the relevant car wash's
   timezone at the edge.
7. **Reversible decisions stay reversible.** No vendor API leaks into domain
   logic. Supabase/Vercel are infrastructure, swappable for self-hosted Postgres
   + a container host (see §9).

---

## 2. High-level topology

```
                         ┌─────────────────────────┐
                         │  Web (Next 16, Vercel)  │
   browser ─────────────▶│  - admin & operator UI  │
                         │  - i18n, charts          │
                         └───────┬─────────┬────────┘
                                 │ REST    │ Realtime (subscribe)
                                 │ (typed) │
                 ┌───────────────▼──┐   ┌──▼───────────────────────┐
                 │ API (FastAPI)    │   │ Supabase Realtime         │
                 │ - business logic │   │ - postgres_changes        │
                 │ - tenant scoping │   │ - gated by RLS            │
                 │ - OpenAPI        │   └──┬────────────────────────┘
                 └───────┬──────────┘      │
                         │ SQLAlchemy      │
                 ┌───────▼─────────────────▼────────────────────────┐
                 │ Supabase Postgres (Frankfurt)                     │
                 │ - schema + Alembic migrations                     │
                 │ - RLS policies (realtime-exposed tables)          │
                 │ - Supabase Auth (auth.users) for email/password   │
                 └───────────────────────────────────────────────────┘

Future: apps/mobile (Expo, REST client) · apps/ml (FastAPI + CV, ANPR)
```

**Read/write split (MVP):**

- **Writes & business reads** (create order, close order, lists, stats):
  Web → FastAPI (REST). FastAPI verifies the Supabase JWT, derives tenant
  context, enforces scoping, talks to Postgres.
- **Live board reads** (boxes/orders changing in real time): Web subscribes to
  Supabase Realtime directly, scoped to a `car_wash_id`; RLS guarantees a user
  only receives rows for car washes they belong to.

---

## 3. Tenancy model (three levels)

The owner of a car-wash network is the top tenant. Locations under it are
operationally isolated, but the owner can roll up analytics across all of them.

```
organization  (the network / owner account; holds default_currency, default locale, plan)
   └── car_wash  (a physical location; holds its own currency, timezone, country)
          ├── boxes
          ├── shifts
          ├── orders ─ order_services
          ├── services / packages / pricing
          └── clients / cars  (network-shared registry, see §5)

users  (one identity) ── memberships ──┐
                                        ├── org-level role  (owner / org_admin)  → all car washes + cross-wash stats
                                        └── location role   (manager / washer)   → a single car wash
```

### `memberships`

A single, flexible link table:

| column            | meaning                                                            |
|-------------------|--------------------------------------------------------------------|
| `user_id`         | references `auth.users`                                             |
| `organization_id` | always set                                                         |
| `car_wash_id`     | **nullable**. NULL = org-wide membership (owner/org_admin)         |
| `role`            | enum: `owner`, `org_admin`, `manager`, `washer`                    |

- `car_wash_id IS NULL` + role `owner`/`org_admin` ⇒ access to **every** car
  wash in the organization, plus cross-wash analytics.
- `car_wash_id` set + role `manager`/`washer` ⇒ scoped to that one location.

### Tenant context

Every authenticated request resolves a **TenantContext**:

```
TenantContext = {
  user_id,
  organization_id,
  accessible_car_wash_ids: [...],   // all, if org-level; one, if location-level
  role,
  active_car_wash_id,               // the location currently being operated on
}
```

A FastAPI dependency builds this from the JWT + `memberships` and injects it
into every handler. **No query touches operational tables without it.**

---

## 4. Authentication & authorization

- **Authentication:** Supabase Auth, email + password (MVP). Supabase issues a
  JWT. The web app holds the session via the Supabase JS client.
- **API auth:** FastAPI verifies the Supabase JWT (signature + claims) on every
  request via a dependency. It extracts `sub` (auth user id), then loads
  `memberships` to build the `TenantContext`.
- **Authorization:** role-based capability checks in the app layer. A capability
  matrix (`app/auth/capabilities.py`) maps `role → allowed actions` as stable
  codes (e.g. `orders.close`, `pricing.edit`, `users.manage`); routes gate writes
  with `dependencies=[Depends(require_capability(...))]` (`app/auth/guards.py`),
  and `GET /me` surfaces the caller's capability codes so the web can mirror the
  matrix in the UI. Reads are open in-scope; writes are gated. `washer` is
  read-only (`orders.view`) in the web MVP.
  - **`users.manage` nuance:** the capability opens the door for `manager`,
    `org_admin`, and `owner`, but a `manager` may manage **only washers at their
    own active car wash** — that narrowing is enforced in the members endpoints,
    not by the capability alone. `org_admin`/`owner` manage staff org-wide.
  - Granular per-permission flags (like the old `cw_finish_order`) remain a
    post-MVP refinement.

> Phone/SMS-OTP login and granular permissions are explicitly deferred. The auth
> module is isolated so swapping/extending the method later is local.

---

## 5. Data model (MVP)

Canonical, normalized, locale-agnostic. This section is the conceptual model;
the **canonical column-level reference is `docs/DB.md`** (kept in sync with
migrations `0001`–`0020`). Where the two differ, DB.md wins.

**Tenancy & identity**
- `organizations` — `id`, `name`, `default_currency` (ISO 4217; the fallback a
  new car wash inherits), `default_locale`, `plan`, `created_at`.
- `car_washes` — `id`, `organization_id`, `name`, `timezone` (IANA, e.g.
  `Asia/Almaty`), **`currency` (ISO 4217, the operative currency)**, **`country`
  (ISO 3166-1 alpha-2, drives plate rendering)**, `address`, `is_active`.
- `profiles` — mirror of `auth.users`: `id`, `full_name`, `locale`, `avatar_url`.
- `memberships` — see §3.

**Catalog / pricing**
- `car_types` — body classes (sedan, SUV, …); per-organization.
- `services` — service definitions; per-organization.
- `service_prices` — `service_id` × `car_type_id` → `amount_minor`. Per car wash
  (or per org with overrides — decided in Phase 1).
- `packages`, `package_services`, `package_prices` — bundles by car type.

Catalog entities (`car_types`, `services`, `packages`) and `boxes` are **soft
archived** via an `is_active` flag rather than deleted; the API exposes matching
**restore** endpoints so an archived entity can be brought back.

**Operations**
- `boxes` — `id`, `car_wash_id`, `name`, `status` (`free` | `busy`), `active_order_id`.
- `shifts` — `id`, `car_wash_id`, `opened_by`, `opened_at`, `closed_at` (UTC).
- `clients` — `id`, `organization_id`, `name`, `phone`, `kind` (`walkin` |
  `regular` | `corporate`). Deduped per org by phone.
- `cars` — `id`, `organization_id`, `plate`, `car_type_id`, `brand`/`model`
  (free text MVP). Deduped per org by normalized plate.
- `client_cars` — link.
- `orders` — `id`, `car_wash_id`, `box_id`, `shift_id`, **`client_car_id`
  (nullable — walk-ins)**, **`plate` (nullable, for anonymous walk-ins)**,
  `car_type_id` (snapshots the body class used for pricing), **`number`
  (per-car-wash monotonic receipt number)**, `status` (`queued` | `in_progress`
  | `done` | `cancelled`), an explicit **money breakdown** `subtotal_minor` /
  `discount_amount_minor` / `total_minor` with `discount_type` and
  `authorized_by` (discount provenance), `currency` (snapshotted at sale time),
  `payment_status` (denormalized cache, see below), `created_by`, `finished_by`,
  `started_at`, `finished_at` (UTC), `package_id` (nullable).
- `order_services` — `order_id`, `service_id`, `unit_amount_minor`, `qty`.
- `order_washers` — `order_id`, `user_id`, `share_bps`, `earned_amount_minor`
  (payroll snapshotted at sale time so historical pay never moves).
- `payments` — first-class money against an order (`method`, `kind`,
  `amount_minor`, `currency`); several per order (mixed tender, prepay + top-up).
  They are the **source of truth** for `orders.payment_status`; a refund is a row
  with `kind='refund'` and a positive amount, never a negative payment.
- `cash_movements` — non-sale cash events during a shift (expense / payout /
  collection / deposit). `shifts` also carry the till fields (opening float,
  counted cash, expected close).
- `car_wash_order_counters` — per-wash allocator for `orders.number`.

**Money rule:** any monetary column is `*_amount_minor` (BIGINT, `>= 0`).
Catalog/price amounts resolve their currency from the **car wash's `currency`**;
orders **snapshot** `currency` at sale time so historical totals never shift.
Never a float, never a bare number. The order breakdown holds an invariant CHECK
`total_minor = subtotal_minor - discount_amount_minor`.

**Status model:** box status is derived from its active order; order status is
the source of truth. Queue = orders with status `queued` for a busy box; closing
the active order promotes the next `queued` order (the old app's behavior,
cleaned up).

---

## 6. Tenant isolation enforcement

Two complementary layers:

1. **App layer (primary).** Every repository function requires a `TenantContext`
   and filters by `car_wash_id ∈ accessible_car_wash_ids` (and
   `organization_id`). This is the main guarantee for all REST traffic. The API
   connects as the DB **owner**, which bypasses RLS — so this layer is always the
   effective control for API queries.
2. **Postgres RLS (defense in depth, all tenant tables).** Since Phase 6a, RLS
   is enabled on **every** tenant table with membership-gated `SELECT` policies,
   via two `SECURITY DEFINER` helpers (`auth_user_car_wash_ids()`,
   `auth_user_org_ids()`). This protects the anon/`authenticated` client path —
   the realtime channel the web subscribes to directly (`orders`, `boxes`) and
   any future direct read — without routing it through the API. Cross-tenant
   denial across all tables is proven by `tests/test_rls_coverage.py`.

---

## 7. Realtime strategy

- The live boxes board and order queue update via **Supabase Realtime**
  (`postgres_changes` on `orders` and `boxes`), filtered client-side by
  `car_wash_id` and gated server-side by RLS.
- FastAPI does **not** manage websockets. This removes the entire hand-rolled
  Socket.io layer of the old app and keeps the API stateless and serverless-friendly.

### Optimistic UI + realtime reconciliation

Order actions (create / close / cancel / record-payment) must feel **instant**,
so they do not wait on the server round trip:

- The mutation's `onMutate` writes the change into the TanStack Query caches
  immediately — the board's active-orders list, the boxes list, and the open
  order detail — via pure reducers in `apps/web/src/lib/order-cache.ts` (create
  inserts an optimistic row with a client-minted `optimistic-…` id and flips the
  box busy; close/cancel remove the order and promote the next queued order;
  payment appends and re-derives the payment status).
- **Reconciliation and rollback run on the global TanStack mutation cache**, not
  per-hook, so they complete even after the component that fired the mutation has
  unmounted (intake navigates to the board on submit). On success the optimistic
  row is replaced by the authoritative server row; on error the cache snapshot is
  restored and a localized toast is shown.
- **Realtime PATCHES the cache by id** rather than refetching: a change to an
  order already in the cache overlays its scalar fields (and so de-dupes our own
  echo — no flicker, no doubles). A change it cannot render from the raw row
  (a new order from another client, which lacks the joined washers/client) marks
  itself unhandled and schedules **one debounced background refetch** that
  reconciles without a visible reload.

---

## 8. Internationalization & localization

First-class, from day one. The system must run for any country/language/currency.

**Language (i18n)**
- Web uses `next-intl` (App Router). Message catalogs per locale under
  `apps/web/messages/{en,ru,kk}.json`; the locale set is extensible by adding a
  file — no code changes.
- The API returns **stable codes**, never localized prose: enum values
  (`order.status = "queued"`), and machine error codes
  (`error.code = "shift.not_open"`, `auth.forbidden`). The web maps codes →
  localized strings.
- Validation errors carry field + code, not a sentence.
- **Error-UX standard (Phase 4d):** the web funnels order / shift / admin write
  failures through one consistent error dialog (`components/ui/error-dialog.tsx`,
  fed by `lib/action-error.ts`) that reads the backend's stable `error.code`,
  renders the localized message + actions from the catalogs, and falls back to a
  generic localized message for an uncoded error.

**Currency**
- Operative currency lives on the **`car_wash`**; `organizations.default_currency`
  is the fallback a new car wash inherits. Stored as ISO 4217 code; orders
  snapshot it at sale time.
- All amounts are integer minor units. Formatting happens on the edge with
  `Intl.NumberFormat(locale, { style: 'currency', currency })`.

**Time**
- All timestamps stored as `timestamptz` in **UTC**.
- Each `car_wash` has an IANA `timezone`. Display and "today/this shift"
  boundaries are computed in the car wash's timezone at the edge.
- Never store or compare naive local times.

**Tenant-authored text**
- Service/package names are content authored by the tenant and stored as
  entered (single language for MVP). A translations table for tenant content is
  a post-MVP option.

---

## 9. Deployment topology

| Component | MVP host | Portability path |
|-----------|----------|------------------|
| Web (Next) | Vercel | any Node host / container |
| API (FastAPI) | Vercel (zero-config Python) | Dockerfile shipped → Fly/Railway/own VPS |
| Postgres | Supabase (Frankfurt) | `pg_dump` → self-hosted Postgres; or self-host full Supabase via Docker |
| Auth | Supabase Auth | self-host GoTrue, or swap to Auth.js/custom |
| Realtime | Supabase Realtime | self-host, or Postgres LISTEN/NOTIFY |

Domain logic depends only on a Postgres connection string and the OpenAPI
contract — not on Supabase SDKs — so moving to a VPS is an env + infra change,
not a rewrite.

### Runtime DB pooling

The API is pinned to `fra1`, next to the Supabase DB, so DB work is sub-50ms in
production and the user→Frankfurt network dominates. The async engine is built
**once** in the FastAPI lifespan handler and reused across requests (and, with
Vercel **Fluid Compute** — `apps/api/vercel.json` `"fluid": true` — across
invocations of a warm instance), never per request. Two strategies are
selectable via `DB_POOL_MODE`:

- **`warm`** (default) — a kept-alive pool (`pool_pre_ping` + `pool_recycle`)
  over the **direct/session** connection (`POSTGRES_URL_NON_POOLING`), with
  prepared statements enabled. Best for a persistent server and for Fluid
  Compute. `pool_pre_ping` costs one round trip per checkout — negligible next to
  a co-located DB, noticeable only from a remote dev laptop.
- **`serverless`** — the Supavisor **transaction pooler** (`POSTGRES_URL`) with
  `NullPool` and prepared statements disabled (`statement_cache_size=0`), for
  short-lived stateless invocations that should hold no connection.

Alembic is unaffected: DDL always runs over the direct URL via the sync psycopg
driver (see `migrations/env.py`).

---

## 10. Stack summary

**Web** — Next 16 (App Router, TS), Tailwind CSS v4 + shadcn/ui, TanStack Query,
React Hook Form + Zod, next-intl, Supabase JS (auth + realtime only), generated
OpenAPI client, Recharts/Tremor for charts.

**API** — Python 3.13+, FastAPI, Uvicorn, SQLAlchemy 2.0 (async) + Alembic,
Pydantic v2 + pydantic-settings, pytest + httpx.

**Shared** — `packages/shared`: generated TS types from OpenAPI + shared
enums/constants.

**Tooling** — `mise` (tool versions), `pnpm` workspaces (JS), `uv` (Python),
Biome (TS lint/format), Ruff + mypy (Python), Lefthook (git hooks),
commitlint (Conventional Commits), GitHub Actions (CI).

**Repo layout**

```
carswash/
  apps/
    web/        # Next 16
    api/        # FastAPI
    # mobile/   # Expo            (post-MVP)
    # ml/       # FastAPI + CV    (post-MVP)
  packages/
    shared/     # generated types + shared constants
  docs/         # this folder
  .github/      # CI
```

---

## 11. Out of scope for MVP (planned later)

CRM integrations (Bitrix24 in/out webhooks + public partner API), online
booking, push notifications, the Expo washer app, and the AI/ANPR ML service.
Each has a dedicated post-MVP phase in `ROADMAP.md`. The architecture leaves
clean seams for all of them.

# Phase 6a — authorization audit

Every router endpoint was reviewed for two properties:

1. **Capability guard** — each *mutating* endpoint (`POST`/`PUT`/`PATCH`/`DELETE`)
   is gated by `require_capability(...)` (via `dependencies=[...]`). Reads are
   intentionally open **in scope** (any role that can reach the tenant may read),
   per ARCHITECTURE §4 and CLAUDE.md ("Reads allowed in-scope; writes gated").
2. **Tenant scoping** — every operational query is scoped to the caller's tenant:
   organization-scoped tables via `ctx.organization.id`, car-wash-scoped ones via
   `active_car_wash(ctx)` (the `X-Car-Wash-Id` header, validated against
   `accessible_car_wash_ids`). Cross-tenant rows are invisible (404), never edited.

The API connects as the database **owner** and bypasses RLS; the tenant scoping
above is the primary control, and the Phase 6a RLS (migration 0021, verified by
`tests/test_rls_coverage.py`) is defense-in-depth behind it.

Legend: **W** = write (capability-gated), **R** = read (open in-scope).

| Router | Endpoint | Type | Capability | Tenant scoping | OK |
|---|---|---|---|---|---|
| catalog | `POST /car-types` | W | `catalog.manage` | sets `organization_id = ctx.org` | ✅ |
| catalog | `PATCH /car-types/{id}` | W | `catalog.manage` | 404 unless `org` matches | ✅ |
| catalog | `POST /car-types/{id}/archive`,`/restore` | W | `catalog.manage` | 404 unless `org` matches | ✅ |
| catalog | `POST /services`, `PATCH`, `archive`, `restore` | W | `catalog.manage` | org-scoped (create sets / mutate checks `org`) | ✅ |
| catalog | `POST /packages`, `PATCH`, `archive`, `restore` | W | `catalog.manage` | org-scoped | ✅ |
| catalog | `PUT /packages/{id}/services` | W | `catalog.manage` | 404 unless package's `org` matches | ✅ |
| catalog | `GET /car-types`,`/services`,`/packages` | R | — | filtered by `ctx.org` | ✅ |
| pricing | `PUT /service-prices` | W | `pricing.edit` | `active_car_wash(ctx)` | ✅ |
| pricing | `PUT /package-prices` | W | `pricing.edit` | `active_car_wash(ctx)` | ✅ |
| pricing | `GET /service-prices`,`/package-prices` | R | — | `active_car_wash(ctx)` | ✅ |
| boxes | `POST /boxes` | W | `boxes.manage` | `active_car_wash(ctx)` | ✅ |
| boxes | `PATCH /boxes/{id}`, `archive`, `restore` | W | `boxes.manage` | `_box_or_404(active_car_wash)` | ✅ |
| boxes | `GET /boxes` | R | — | `active_car_wash(ctx)` | ✅ |
| shifts | `POST /shifts/open` | W | `shifts.manage` | `active_car_wash(ctx)` | ✅ |
| shifts | `POST /shifts/close` | W | `shifts.manage` | `active_car_wash(ctx)` | ✅ |
| shifts | `POST /shifts/current/cash-movements` | W | `cash.record` | `active_car_wash(ctx)` | ✅ |
| shifts | `GET /shifts/current` | R | — | `active_car_wash(ctx)` | ✅ |
| orders | `POST /orders` | W | `orders.create` | `active_car_wash(ctx)`; box/shift bound to it | ✅ |
| orders | `POST /orders/{id}/close` | W | `orders.close` | `_order_for_update(id, active_car_wash)` | ✅ |
| orders | `POST /orders/{id}/cancel` | W | `orders.close` | `_order_for_update(id, active_car_wash)` | ✅ |
| orders | `POST /orders/{id}/payments` | W | `payments.record` | `_order_for_update(id, active_car_wash)` | ✅ |
| orders | `GET /orders`, `/orders/{id}`, `/payments` | R | — | `active_car_wash(ctx)` | ✅ |
| members | `POST /members` | W | `users.manage` **+ rate limit** | `ctx.org` + `_authorize_assignment` (manager ⇒ washers at own wash) | ✅ |
| members | `PATCH /members/{id}` | W | `users.manage` | `_load_target` (org-scoped) + `_authorize_target` | ✅ |
| members | `DELETE /members/{id}` | W | `users.manage` | `_load_target` + `_authorize_target` + no self-remove | ✅ |
| members | `GET /members` | R | `users.manage` | `ctx.org`; manager narrowed to own wash | ✅ |
| stats | `GET /summary`,`/by-*`,`/timeseries` | R | `stats.view` | `active_car_wash(ctx)` | ✅ |
| stats | `GET /org-summary` | R | `stats.view_org` | org rollup over `accessible_car_wash_ids` | ✅ |
| lookup | `GET /clients`,`/cars`,`/staff`,`/clients/{id}/cars` | R | — | `ctx.org` / `active_car_wash(ctx)` | ✅ |
| me | `GET /me` | R | — | self (tenant context) | ✅ |

## Findings

**None open.** Every mutating endpoint has both a capability guard and tenant
scoping. The one change made during the audit was operational, not a gap:

- **`POST /members`** (member invite) now carries an in-memory rate limit
  (`app/rate_limit.py`) in addition to its `users.manage` guard, because it
  provisions Supabase auth users. Modest, env-tunable defaults
  (`RATE_LIMIT_INVITE_MAX` / `RATE_LIMIT_INVITE_WINDOW_SECONDS`); returns `429`
  with the stable code `rate_limited`. Platform-level (edge/WAF) limiting arrives
  with the deploy phase (Phase 7).

## Notes

- Reads without a capability guard are **by design** (open in scope). Where a
  read is reserved (statistics), it is capability-gated (`stats.view` /
  `stats.view_org`).
- `washer` remains read-only operationally (`orders.view` only), verified by
  `tests/test_auth.py`.

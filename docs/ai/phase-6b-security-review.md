# Phase 6b — security review

Scope: the CarsWash MVP surface as of Phase 6b (Next 16 web + FastAPI API +
Supabase Postgres). This is a pre-deploy review of the controls that already
exist, a record of what was hardened in this phase, and an explicit list of
items **deferred to Phase 7 (deploy)** with reasons. It complements — and does
not repeat — the Phase 6a authorization audit
([`phase-6a-authz-audit.md`](./phase-6a-authz-audit.md)).

Legend: ✅ verified in-scope · 🔧 hardened this phase · ⏭️ deferred (with reason).

---

## 1. Authentication — JWT verification ✅

Supabase-issued access tokens are verified in `app/auth/jwt.py`:

- **Algorithm is taken from the token header**, then the matching key path is
  used — never trusting a client-declared secret:
  - asymmetric (`RS*`/`ES*`/`EdDSA`/`PS*`) → verified against the project **JWKS**
    (`{SUPABASE_URL}/auth/v1/.well-known/jwks.json`), cached for 10 min. This is
    the **primary** path: the project signs with **ES256**.
  - symmetric (`HS*`) → verified against the shared `SUPABASE_JWT_SECRET`
    (fallback / used by tests).
- **Audience** (`authenticated`) and signature/expiry are enforced by PyJWT;
  any missing, malformed, expired, or wrong-audience token → **401** with a
  stable `{"code": ...}` body and a `WWW-Authenticate: Bearer` challenge
  (`AuthError`). No token contents are logged.
- The verified `sub` (uuid) is the only identity the API trusts; tenant scope is
  derived server-side from `memberships` (§2), never from client-supplied claims
  beyond `sub`.

Covered by `tests/test_auth.py` (accept/deny paths, alg detection, expiry).

## 2. Authorization — capability + tenant scoping ✅

Per the Phase 6a audit (unchanged in 6b): **every mutating endpoint** carries a
`require_capability(...)` guard **and** tenant scoping; reads are open in-scope
(reserved reads — statistics — are capability-gated). See the endpoint-by-
endpoint matrix in `phase-6a-authz-audit.md`. Key invariants re-confirmed:

- Writes gated by the role→capability matrix (`app/auth/capabilities.py`) via
  `dependencies=[Depends(require_capability(...))]`.
- Org-scoped tables filter by `ctx.organization.id`; car-wash-scoped ones by
  `active_car_wash(ctx)` (the `X-Car-Wash-Id` header validated against
  `accessible_car_wash_ids`).
- `washer` is **read-only** operationally (`orders.view` only) — verified in the
  API (`tests/test_auth.py`) and now end-to-end in the web
  (`e2e/auth.spec.ts`: no create/admin affordances).

## 3. Row-Level Security — defense in depth ✅

RLS is enabled on **all tenant tables** (migration `0021`, Phase 6a), not just
`orders`/`boxes`. The API connects as the table **owner** and **bypasses** RLS
by design — tenant scoping in the query layer (§2) is the primary control; RLS
guards the `authenticated`/`anon` client paths (Supabase Realtime, any direct
PostgREST access). `tests/test_rls_coverage.py` proves **cross-tenant denial on
every tenant table** for the `authenticated` role, and that the owner connection
still sees both tenants. Do **not** add `FORCE ROW LEVEL SECURITY` (it would
break the owner/API path).

## 4. IDOR spot-checks ✅

Object references are resolved through tenant-scoped loaders, so a foreign id is
**invisible** rather than editable:

- orders → `_order_for_update(id, active_car_wash)` ⇒ 404 for another wash's id;
- boxes → `_box_or_404(active_car_wash)`; members → `_load_target` (org-scoped);
- pricing/catalog mutations re-check `org`/car-wash ownership before writing.

Cross-tenant denial is already automated (`tests/test_cross_tenant.py` +
`tests/test_rls_coverage.py`); no new IDOR was found. Foreign ids return
404/403, never a partial leak.

## 5. Secrets hygiene ✅

- `.env` / `.env.local` are git-ignored; only `*.env.example` are tracked.
  `git log --all -- '**/.env' '**/.env.local'` ⇒ **no real env file ever
  committed**. A tree/history scan for token material (`eyJ...`, service-role
  values, live DSNs) found only **variable names** and the documented local test
  password (`postgres:postgres`) — no live secrets.
- The **service-role key** is server-only (`app/services/supabase_admin.py`,
  `scripts/seed.py`); it never reaches the web bundle (the web receives only
  `NEXT_PUBLIC_*` — URL + anon key).
- No secrets in code; all config via `pydantic-settings` / Next env (§7 of
  CONVENTIONS).

## 6. Rate limiting ✅ / ⏭️

- **In-app:** the auth-sensitive `POST /members` invite (provisions Supabase
  auth users) is rate-limited in-memory (fixed window) in `app/rate_limit.py`
  → **429** `{"code": "rate_limited"}`, env-tunable. Per-instance only.
- ⏭️ **Platform limiting (edge/WAF, global):** deferred to **Phase 7 (deploy)** —
  it belongs at the Vercel/edge layer in front of the function, not in app
  memory (which resets per cold start and doesn't coordinate across instances).

## 7. HTTP security headers 🔧

- **Web (added this phase, `apps/web/next.config.ts`):** a response-header set on
  all routes, verified on the live server:
  - `Content-Security-Policy` (CSP-lite): `default-src 'self'`; `frame-ancestors
    'none'`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`;
    `img-src 'self' data: blob:`; `connect-src` restricted to **self + the
    Supabase project (https + wss) + the API origin**. `script-src`/`style-src`
    keep `'unsafe-inline'` because the App Router emits inline bootstrap without
    a nonce (`'unsafe-eval'` only in dev, for React Refresh).
  - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
    `Referrer-Policy: strict-origin-when-cross-origin`,
    `Permissions-Policy: camera=(), microphone=(), geolocation=(),
    browsing-topics=()`, `Strict-Transport-Security` (2y, includeSubDomains,
    preload).
- ⏭️ **Nonce-based strict `script-src`:** deferred — requires per-request nonce
  injection in the proxy/middleware and wiring through Next; the CSP-lite above
  already removes framing/object/base-uri/egress classes of risk.
- ⏭️ **API CORS tightening:** the API currently allows all origins
  (`allow_origins=["*"]`, no credentials — it uses `Authorization` bearer +
  `X-Car-Wash-Id`, **no cookies**). Restricting to the known web origin(s) is a
  Phase 7 (deploy) task, when the production origins are known. Low risk today:
  no ambient credentials are accepted, so a hostile origin cannot ride a user's
  session.

## 8. Error responses leak no internals ✅

`app/observability.py`:

- Handlers on Starlette's base `HTTPException` (stable `detail.code`, preserved
  `WWW-Authenticate`) and on unhandled `Exception` (→ `{"detail": {"code":
  "internal_error"}}`) attach only the **request id** — never a stack trace,
  SQL, or internal message. The trace is logged **server-side** under the id.
- The structured access log records `request_id, method, path, status,
  duration, client` — **never** bodies, query strings, or headers (they can
  carry tokens/PII).

## 9. Dependency audit 🔧

Run on this branch:

- **JS — `pnpm audit --prod`:** 1 **moderate** (`postcss < 8.5.10`, GHSA-qx2v-…),
  a **transitive build-time** dependency pulled by `next`. Not runtime-reachable
  by the app (build tooling only). **No high/critical.** Tracked; it clears when
  Next bumps its bundled postcss — not overridden to avoid diverging from Next's
  pinned toolchain.
- **Python — `pip-audit` (OSV):** found 1 **moderate** — `pydantic-settings
  2.14.1` (GHSA-4xgf-cpjx-pc3j, a symlink-following read outside the secrets
  dir, unreachable here as the app doesn't use `NestedSecretsSettingsSource`).
  **Resolved** by bumping to `>=2.14.2`; a re-audit reports **no known
  vulnerabilities**. See `## Appendix A`.

Policy: high/critical must be resolved or explicitly justified before deploy;
moderate/low are recorded and tracked (and resolved when the fix is a safe bump,
as above).

## 10. Web e2e + accessibility 🔧

- **Playwright e2e** (`apps/web/e2e`, chromium) exercises the core operator
  journey against the **real stack** (local API + built web + live Supabase),
  gated on secrets. It doubles as a security regression harness for the
  authn/authz boundary (unauth → `/login`; washer read-only; manager full path).
- **axe (`@axe-core/playwright`)** asserts **zero serious/critical** WCAG 2.1
  A/AA violations on the core screens in **both** themes.

---

## Findings & deferred items

| # | Area | Status | Note |
|---|------|--------|------|
| 1 | Auth (JWT) | ✅ | JWKS/ES256 primary + HS256 fallback; alg from header; 401 + stable codes. |
| 2 | Authz (capability + tenant) | ✅ | Per 6a audit; no open gap. |
| 3 | RLS | ✅ | All tenant tables; owner bypass by design; cross-tenant denial tested. |
| 4 | IDOR | ✅ | Foreign ids → 404/403 via scoped loaders; tested. |
| 5 | Secrets | ✅ | History clean; service-role server-only; `.env*` ignored. |
| 6 | Rate limiting (app) | ✅ | Invite endpoint 429; env-tunable. |
| 7 | Security headers (web) | 🔧 | Added CSP-lite + frame/nosniff/referrer/permissions/HSTS. |
| 8 | Error leakage | ✅ | Request-id + stable code only; trace stays server-side. |
| 9 | Dep audit | 🔧 | JS: 1 moderate (transitive postcss, build-time). Python: 1 moderate resolved (pydantic-settings → 2.14.2), re-audit clean. No high/critical. |
| D1 | Platform rate limiting (WAF/edge) | ⏭️ Phase 7 | Belongs at the edge, not app memory. |
| D2 | Nonce-based strict CSP `script-src` | ⏭️ Phase 7 | Needs per-request nonce in the proxy; CSP-lite covers framing/egress now. |
| D3 | API CORS allow-list | ⏭️ Phase 7 | No cookies/ambient creds accepted; restrict to prod origins at deploy. |
| D4 | Transitive `postcss` moderate | ⏭️ tracked | Build-time only; clears on Next's bump. |

**No unexplained findings.** Every open item is deferred with a reason above.

---

## Appendix A — `pip-audit` output

Before (on `pydantic-settings==2.14.1`):

```
Found 1 known vulnerability in 1 package
Name              Version ID                  Fix Versions
----------------- ------- ------------------- ------------
pydantic-settings 2.14.1  GHSA-4xgf-cpjx-pc3j 2.14.2
```

After bumping to `pydantic-settings>=2.14.2` and re-locking:

```
No known vulnerabilities found
```

Command: `uv run --with pip-audit pip-audit --vulnerability-service osv`
(run from `apps/api`).

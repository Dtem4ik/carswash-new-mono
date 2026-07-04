"""extend rls to all remaining tenant tables (defense in depth)

Phase 1 (migration 0004) enabled Row-Level Security only on the realtime-exposed
``orders`` and ``boxes``. This migration completes the picture: RLS with
membership-gated ``SELECT`` policies on **every** tenant table, so the
anon/authenticated client path (Supabase Realtime today, any direct PostgREST
read tomorrow) can never see another tenant's rows even if the API is bypassed.

The API connects as the table **owner** (``postgres`` / the Supabase service
role) and therefore continues to BYPASS RLS — RLS is not FORCED — so server-side
behavior is unchanged. Only the ``authenticated`` role is filtered, by two
``SECURITY DEFINER`` helpers:

* ``auth_user_car_wash_ids()`` (from 0004) — the car washes a user can access;
* ``auth_user_org_ids()`` (added here) — the organizations a user belongs to.

Each table's policy uses whichever tenant key it carries (``car_wash_id``,
``organization_id``, its own ``id``, or a parent lookup for the join tables).

Revision ID: 0021
Revises: 0020
Create Date: 2026-07-04
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# Organizations a user belongs to (mirror of auth_user_car_wash_ids for the
# org-scoped tables). SECURITY DEFINER so it reads memberships as the owner and
# never recurses into memberships' own RLS policy.
ORG_HELPER_FN = """
CREATE OR REPLACE FUNCTION public.auth_user_org_ids()
RETURNS SETOF uuid
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT m.organization_id
    FROM memberships m
    WHERE m.user_id = auth.uid();
$$;
"""

# table -> USING predicate for the membership-gated SELECT policy.
# orders and boxes are intentionally absent (handled by migration 0004).
_CAR_WASH_IDS = "(SELECT public.auth_user_car_wash_ids())"
_ORG_IDS = "(SELECT public.auth_user_org_ids())"

POLICIES: dict[str, str] = {
    # Direct car_wash_id.
    "shifts": f"car_wash_id IN {_CAR_WASH_IDS}",
    "service_prices": f"car_wash_id IN {_CAR_WASH_IDS}",
    "package_prices": f"car_wash_id IN {_CAR_WASH_IDS}",
    "payments": f"car_wash_id IN {_CAR_WASH_IDS}",
    "cash_movements": f"car_wash_id IN {_CAR_WASH_IDS}",
    "car_wash_order_counters": f"car_wash_id IN {_CAR_WASH_IDS}",
    # The car wash is itself keyed by the accessible-car-wash set.
    "car_washes": f"id IN {_CAR_WASH_IDS}",
    # Direct organization_id.
    "car_types": f"organization_id IN {_ORG_IDS}",
    "services": f"organization_id IN {_ORG_IDS}",
    "packages": f"organization_id IN {_ORG_IDS}",
    "clients": f"organization_id IN {_ORG_IDS}",
    "cars": f"organization_id IN {_ORG_IDS}",
    "memberships": f"organization_id IN {_ORG_IDS}",
    # The organization is keyed by the caller's org set.
    "organizations": f"id IN {_ORG_IDS}",
    # Join tables: resolve the tenant through the parent row.
    "order_services": (
        "EXISTS (SELECT 1 FROM orders o WHERE o.id = order_services.order_id"
        f" AND o.car_wash_id IN {_CAR_WASH_IDS})"
    ),
    "order_washers": (
        "EXISTS (SELECT 1 FROM orders o WHERE o.id = order_washers.order_id"
        f" AND o.car_wash_id IN {_CAR_WASH_IDS})"
    ),
    "package_services": (
        "EXISTS (SELECT 1 FROM packages p WHERE p.id = package_services.package_id"
        f" AND p.organization_id IN {_ORG_IDS})"
    ),
    "client_cars": (
        "EXISTS (SELECT 1 FROM clients c WHERE c.id = client_cars.client_id"
        f" AND c.organization_id IN {_ORG_IDS})"
    ),
    # A user sees only their own profile row.
    "profiles": "id = auth.uid()",
}


def upgrade() -> None:
    op.execute(ORG_HELPER_FN)
    op.execute("GRANT EXECUTE ON FUNCTION public.auth_user_org_ids() TO authenticated")

    for table, predicate in POLICIES.items():
        op.execute(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY")
        # Grant SELECT so RLS filters rows for the authenticated role; without a
        # grant the role is denied outright (still safe, but the policy is what
        # scopes reads to the caller's tenant).
        op.execute(f"GRANT SELECT ON public.{table} TO authenticated")
        op.execute(
            f"CREATE POLICY {table}_select_by_membership ON public.{table}"
            f" FOR SELECT TO authenticated USING ({predicate})"
        )


def downgrade() -> None:
    for table in POLICIES:
        op.execute(f"DROP POLICY IF EXISTS {table}_select_by_membership ON public.{table}")
        op.execute(f"REVOKE SELECT ON public.{table} FROM authenticated")
        op.execute(f"ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY")

    op.execute("REVOKE EXECUTE ON FUNCTION public.auth_user_org_ids() FROM authenticated")
    op.execute("DROP FUNCTION IF EXISTS public.auth_user_org_ids()")

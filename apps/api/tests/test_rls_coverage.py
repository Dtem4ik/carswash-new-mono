"""Cross-tenant RLS denial across every tenant table (defense in depth).

Builds two fully isolated tenants (org A and org B, each an owner with an
org-level membership, a car wash, and one representative row in every tenant
table down to orders/payments/cash movements). Then, under the ``authenticated``
role with each owner's JWT claims, it iterates all tenant tables and asserts:

* a user sees their **own** tenant's row, and
* a user sees **zero** of the other tenant's rows.

Finally it proves the API path is unaffected: the owner/service connection
(``postgres``) bypasses RLS and sees both tenants' rows — exactly how the API
reads today.

Everything runs inside one transaction that is rolled back, and every assertion
is scoped to the fixture's own ids (never a global COUNT), per the shared-dev-DB
rule. Skipped when no database is configured.
"""

from __future__ import annotations

import json
import uuid

import pytest
import sqlalchemy as sa

from app.config import settings
from app.db import sync_dsn

pytestmark = pytest.mark.skipif(
    not settings.postgres_url_non_pooling,
    reason="no database configured (set POSTGRES_URL_NON_POOLING)",
)


def _ids(tag: str) -> dict[str, uuid.UUID]:
    """Deterministic, tenant-scoped ids for one tenant's full graph."""
    ns = uuid.uuid5(uuid.NAMESPACE_DNS, f"rls-coverage/{tag}")
    keys = (
        "user",
        "org",
        "cw",
        "membership",
        "ct",
        "svc",
        "pkg",
        "pkgsvc",
        "sp",
        "pp",
        "client",
        "car",
        "cc",
        "box",
        "shift",
        "order",
        "os",
        "ow",
        "pay",
        "cm",
    )
    return {k: uuid.uuid5(ns, k) for k in keys}


# table -> the column holding the representative row's id for that tenant.
# Ordering is irrelevant; every tenant table the migrations gate is covered.
TENANT_TABLES: dict[str, str] = {
    "organizations": "org",
    "car_washes": "cw",
    "memberships": "membership",
    "profiles": "user",
    "car_types": "ct",
    "services": "svc",
    "packages": "pkg",
    "package_services": "pkgsvc",
    "service_prices": "sp",
    "package_prices": "pp",
    "clients": "client",
    "cars": "car",
    "client_cars": "cc",
    "boxes": "box",
    "shifts": "shift",
    "car_wash_order_counters": "cw",  # PK is car_wash_id
    "orders": "order",
    "order_services": "os",
    "order_washers": "ow",
    "payments": "pay",
    "cash_movements": "cm",
}
# The id column to filter/select on (car_wash_order_counters keys on car_wash_id).
_ID_COLUMN = {"car_wash_order_counters": "car_wash_id"}


def _insert_tenant(conn: sa.Connection, i: dict[str, uuid.UUID]) -> None:
    """Insert one representative row into every tenant table for tenant ``i``."""
    conn.execute(sa.text("INSERT INTO auth.users (id) VALUES (:u)"), {"u": i["user"]})
    conn.execute(
        sa.text(
            "INSERT INTO organizations (id, name, default_currency, default_locale)"
            " VALUES (:org, 'RLS', 'KZT', 'ru')"
        ),
        {"org": i["org"]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO car_washes (id, organization_id, name, timezone, currency)"
            " VALUES (:cw, :org, 'CW', 'Asia/Almaty', 'KZT')"
        ),
        i,
    )
    # Owner: org-level membership so auth_user_car_wash_ids() expands to the org.
    conn.execute(
        sa.text(
            "INSERT INTO memberships (id, user_id, organization_id, car_wash_id, role)"
            " VALUES (:membership, :user, :org, NULL, 'owner'::membership_role)"
        ),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO car_types (id, organization_id, name) VALUES (:ct, :org, 'Sedan')"),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO services (id, organization_id, name) VALUES (:svc, :org, 'Wash')"),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO packages (id, organization_id, name) VALUES (:pkg, :org, 'Std')"),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO package_services (id, package_id, service_id) VALUES (:pkgsvc, :pkg, :svc)"
        ),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO service_prices (id, car_wash_id, service_id, car_type_id, amount_minor)"
            " VALUES (:sp, :cw, :svc, :ct, 100000)"
        ),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO package_prices (id, car_wash_id, package_id, car_type_id, amount_minor)"
            " VALUES (:pp, :cw, :pkg, :ct, 150000)"
        ),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO clients (id, organization_id, name) VALUES (:client, :org, 'C')"),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO cars (id, organization_id, plate, car_type_id)"
            " VALUES (:car, :org, 'PLATE', :ct)"
        ),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO client_cars (id, client_id, car_id) VALUES (:cc, :client, :car)"),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO boxes (id, car_wash_id, name) VALUES (:box, :cw, 'B1')"),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO shifts (id, car_wash_id, opened_by) VALUES (:shift, :cw, :user)"),
        i,
    )
    conn.execute(
        sa.text("INSERT INTO car_wash_order_counters (car_wash_id, next_number) VALUES (:cw, 2)"),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO orders (id, car_wash_id, box_id, shift_id, client_car_id, car_type_id,"
            " number, status, subtotal_minor, total_minor, currency, created_by)"
            " VALUES (:order, :cw, :box, :shift, :cc, :ct, 1, 'queued'::order_status,"
            " 100000, 100000, 'KZT', :user)"
        ),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO order_services (id, order_id, service_id, unit_amount_minor, qty)"
            " VALUES (:os, :order, :svc, 100000, 1)"
        ),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO order_washers (id, order_id, user_id, share_bps, earned_amount_minor)"
            " VALUES (:ow, :order, :user, 10000, 0)"
        ),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO payments (id, order_id, car_wash_id, method, amount_minor, currency)"
            " VALUES (:pay, :order, :cw, 'cash'::payment_method, 100000, 'KZT')"
        ),
        i,
    )
    conn.execute(
        sa.text(
            "INSERT INTO cash_movements (id, shift_id, car_wash_id, type, amount_minor, created_by)"
            " VALUES (:cm, :shift, :cw, 'expense'::cash_movement_type, 5000, :user)"
        ),
        i,
    )


def _visible(conn: sa.Connection, table: str, candidate_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    """The candidate ids of ``table`` visible under the current (authenticated) role."""
    col = _ID_COLUMN.get(table, "id")
    rows = (
        conn.execute(
            sa.text(f"SELECT {col} FROM {table} WHERE {col} = ANY(:ids)"),
            {"ids": candidate_ids},
        )
        .scalars()
        .all()
    )
    return {r if isinstance(r, uuid.UUID) else uuid.UUID(str(r)) for r in rows}


def _as_authenticated(conn: sa.Connection, sub: uuid.UUID) -> None:
    conn.execute(sa.text("SET LOCAL ROLE authenticated"))
    conn.execute(
        sa.text("SELECT set_config('request.jwt.claims', :claims, true)"),
        {"claims": json.dumps({"sub": str(sub)})},
    )


def test_no_cross_tenant_leakage_on_any_tenant_table() -> None:
    a = _ids("a")
    b = _ids("b")
    engine = sa.create_engine(sync_dsn(settings.postgres_url_non_pooling or ""), future=True)
    with engine.connect() as conn:
        trans = conn.begin()
        try:
            _insert_tenant(conn, a)
            _insert_tenant(conn, b)

            for tenant, other in ((a, b), (b, a)):
                _as_authenticated(conn, tenant["user"])
                for table, key in TENANT_TABLES.items():
                    candidates = [tenant[key], other[key]]
                    visible = _visible(conn, table, candidates)
                    assert visible == {tenant[key]}, (
                        f"{table}: authenticated user saw {visible},"
                        f" expected only own row {tenant[key]}"
                    )
                conn.execute(sa.text("RESET ROLE"))

            # API path (owner/service connection) bypasses RLS: both are visible.
            for table, key in TENANT_TABLES.items():
                both = _visible(conn, table, [a[key], b[key]])
                assert both == {a[key], b[key]}, (
                    f"{table}: owner connection should see both tenants, saw {both}"
                )
        finally:
            trans.rollback()
    engine.dispose()

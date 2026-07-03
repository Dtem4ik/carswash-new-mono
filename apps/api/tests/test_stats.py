"""Phase 5: statistics aggregation, tenant scoping, capability gating, org rollup.

Orders are hand-inserted with known amounts, statuses, and timestamps so every
aggregation can be asserted against arithmetic computed here — never against a
live COUNT(*). All rows live under this module's own organizations/car washes and
every assertion is scoped to them (the test DB is the shared dev database). Two
car washes in one org carry **different currencies** (KZT / USD) to prove the org
rollup groups totals by currency instead of summing across them. Skipped without
a DB / JWT secret.
"""

from __future__ import annotations

import ssl
import time
import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Any

import jwt
import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.db import _async_url
from app.deps import get_session
from app.main import app

_db_ready = bool(settings.postgres_url and settings.supabase_jwt_secret)
pytestmark = pytest.mark.skipif(
    not _db_ready,
    reason="no database / JWT secret configured (set POSTGRES_URL + SUPABASE_JWT_SECRET)",
)

NS = uuid.UUID("00000000-0000-0000-0000-0000000005a0")


def _id(*parts: str) -> uuid.UUID:
    return uuid.uuid5(NS, "/".join(parts))


IDS = {
    "org": _id("org"),
    "org2": _id("org2"),
    "cw": _id("cw"),  # KZT
    "cw2": _id("cw2"),  # USD, same org (for the rollup)
    "owner": _id("owner"),
    "manager": _id("manager"),
    "washer": _id("washer"),
    "owner2": _id("owner2"),
    "w1": _id("w1"),
    "w2": _id("w2"),
    "ct": _id("ct"),
    "ct2": _id("ct2"),
    "s1": _id("s1"),
    "s2": _id("s2"),
    "pk1": _id("pk1"),
    "box": _id("box"),
    "box2": _id("box2"),
    "shift": _id("shift"),
    "shift2": _id("shift2"),
    "oa": _id("oa"),
    "ob": _id("ob"),
    "oc": _id("oc"),
    "od": _id("od"),
    "oe": _id("oe"),
    "of": _id("of"),
}

# A UTC instant that falls on 2026-06-15 in Asia/Almaty (UTC+5 → 17:00 local).
IN_RANGE = "2026-06-15 12:00:00+00"
OUT_RANGE = "2026-06-20 12:00:00+00"
DAY = "2026-06-15"


def _ssl_ctx() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


async def _session_override() -> AsyncIterator[AsyncSession]:
    engine = create_async_engine(
        _async_url(settings.postgres_url or ""),
        connect_args={"statement_cache_size": 0, "ssl": _ssl_ctx()},
        poolclass=NullPool,
    )
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            yield session
    finally:
        await engine.dispose()


app.dependency_overrides[get_session] = _session_override
client = TestClient(app)


def _sync_engine() -> sa.Engine:
    raw = settings.postgres_url_non_pooling or ""
    url = "postgresql+psycopg://" + raw.split("://", 1)[1]
    if "sslmode=" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=require"
    return sa.create_engine(url, future=True)


def _teardown(conn: sa.Connection) -> None:
    cws = [IDS["cw"], IDS["cw2"]]
    conn.execute(sa.text("DELETE FROM orders WHERE car_wash_id = ANY(:cws)"), {"cws": cws})
    conn.execute(sa.text("DELETE FROM shifts WHERE car_wash_id = ANY(:cws)"), {"cws": cws})
    conn.execute(
        sa.text("DELETE FROM organizations WHERE id IN (:a, :b)"),
        {"a": IDS["org"], "b": IDS["org2"]},
    )
    conn.execute(
        sa.text("DELETE FROM auth.users WHERE id = ANY(:ids)"),
        {"ids": [IDS[k] for k in ("owner", "manager", "washer", "owner2", "w1", "w2")]},
    )


def _order(
    conn: sa.Connection,
    *,
    oid: uuid.UUID,
    cw: uuid.UUID,
    box: uuid.UUID,
    shift: uuid.UUID,
    number: int,
    plate: str,
    car_type: uuid.UUID,
    status: str,
    subtotal: int,
    total: int,
    currency: str,
    payment_status: str,
    created_at: str,
    started_at: str | None = None,
    finished_at: str | None = None,
    package: uuid.UUID | None = None,
) -> None:
    discount = subtotal - total
    conn.execute(
        sa.text(
            "INSERT INTO orders (id, car_wash_id, box_id, shift_id, plate, car_type_id, number,"
            " status, subtotal_minor, discount_amount_minor, discount_type, total_minor, currency,"
            " payment_status, package_id, created_by, started_at, finished_at, created_at) VALUES"
            " (:id, :cw, :box, :shift, :plate, :ct, :number, CAST(:status AS order_status),"
            " :subtotal, :discount, 'none'::discount_type, :total, :currency,"
            " CAST(:ps AS order_payment_status), :pkg, :creator, :started, :finished, :created)"
        ),
        {
            "id": oid,
            "cw": cw,
            "box": box,
            "shift": shift,
            "plate": plate,
            "ct": car_type,
            "number": number,
            "status": status,
            "subtotal": subtotal,
            "discount": discount,
            "total": total,
            "currency": currency,
            "ps": payment_status,
            "pkg": package,
            "creator": IDS["owner"],
            "started": started_at,
            "finished": finished_at,
            "created": created_at,
        },
    )


def _setup(conn: sa.Connection) -> None:
    _teardown(conn)
    conn.execute(
        sa.text("INSERT INTO auth.users (id) SELECT unnest(CAST(:ids AS uuid[]))"),
        {"ids": [IDS[k] for k in ("owner", "manager", "washer", "owner2", "w1", "w2")]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO profiles (id, full_name) VALUES"
            " (:w1, 'Ivan Petrov'), (:w2, 'Olga Kim')"
            " ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name"
        ),
        {"w1": IDS["w1"], "w2": IDS["w2"]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO organizations (id, name, default_currency, default_locale) VALUES"
            " (:a, 'Stats Org', 'KZT', 'ru'), (:b, 'Stats Org2', 'KZT', 'ru')"
        ),
        {"a": IDS["org"], "b": IDS["org2"]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO car_washes (id, organization_id, name, timezone, currency) VALUES"
            " (:cw, :a, 'Almaty', 'Asia/Almaty', 'KZT'),"
            " (:cw2, :a, 'Boston', 'Asia/Almaty', 'USD')"
        ),
        {"cw": IDS["cw"], "cw2": IDS["cw2"], "a": IDS["org"]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO memberships (user_id, organization_id, car_wash_id, role) VALUES"
            " (:o, :a, NULL, 'owner'::membership_role),"
            " (:m, :a, :cw, 'manager'::membership_role),"
            " (:w, :a, :cw, 'washer'::membership_role),"
            " (:o2, :b, NULL, 'owner'::membership_role)"
        ),
        {
            "o": IDS["owner"],
            "m": IDS["manager"],
            "w": IDS["washer"],
            "o2": IDS["owner2"],
            "a": IDS["org"],
            "b": IDS["org2"],
            "cw": IDS["cw"],
        },
    )
    conn.execute(
        sa.text(
            "INSERT INTO car_types (id, organization_id, name) VALUES"
            " (:ct, :a, 'Sedan'), (:ct2, :a, 'SUV')"
        ),
        {"ct": IDS["ct"], "ct2": IDS["ct2"], "a": IDS["org"]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO services (id, organization_id, name) VALUES"
            " (:s1, :a, 'Wash'), (:s2, :a, 'Wax')"
        ),
        {"s1": IDS["s1"], "s2": IDS["s2"], "a": IDS["org"]},
    )
    conn.execute(
        sa.text("INSERT INTO packages (id, organization_id, name) VALUES (:pk, :a, 'Deluxe')"),
        {"pk": IDS["pk1"], "a": IDS["org"]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO boxes (id, car_wash_id, name, sort) VALUES"
            " (:b, :cw, 'B1', 1), (:b2, :cw2, 'B1', 1)"
        ),
        {"b": IDS["box"], "b2": IDS["box2"], "cw": IDS["cw"], "cw2": IDS["cw2"]},
    )
    conn.execute(
        sa.text(
            "INSERT INTO shifts (id, car_wash_id, opened_by, opening_float_minor, closed_at)"
            " VALUES (:s, :cw, :o, 0, now()), (:s2, :cw2, :o, 0, now())"
        ),
        {
            "s": IDS["shift"],
            "s2": IDS["shift2"],
            "cw": IDS["cw"],
            "cw2": IDS["cw2"],
            "o": IDS["owner"],
        },
    )

    # CW (KZT) — three done orders in range, one cancelled in range, one out of range.
    _order(
        conn,
        oid=IDS["oa"],
        cw=IDS["cw"],
        box=IDS["box"],
        shift=IDS["shift"],
        number=1,
        plate="AAA 1",
        car_type=IDS["ct"],
        status="done",
        subtotal=30000,
        total=30000,
        currency="KZT",
        payment_status="paid",
        created_at=IN_RANGE,
        started_at=IN_RANGE,
        finished_at="2026-06-15 12:30:00+00",  # 1800s
    )
    _order(
        conn,
        oid=IDS["ob"],
        cw=IDS["cw"],
        box=IDS["box"],
        shift=IDS["shift"],
        number=2,
        plate="BBB 2",
        car_type=IDS["ct"],
        status="done",
        subtotal=50000,
        total=50000,
        currency="KZT",
        payment_status="unpaid",
        created_at=IN_RANGE,
        started_at=IN_RANGE,
        finished_at="2026-06-15 12:50:00+00",  # 3000s
    )
    _order(
        conn,
        oid=IDS["oc"],
        cw=IDS["cw"],
        box=IDS["box"],
        shift=IDS["shift"],
        number=3,
        plate="CCC 3",
        car_type=IDS["ct2"],
        status="done",
        subtotal=40000,
        total=40000,
        currency="KZT",
        payment_status="credit",
        created_at=IN_RANGE,
        package=IDS["pk1"],
        started_at=IN_RANGE,
        finished_at="2026-06-15 13:00:00+00",  # 3600s
    )
    _order(
        conn,
        oid=IDS["od"],
        cw=IDS["cw"],
        box=IDS["box"],
        shift=IDS["shift"],
        number=4,
        plate="DDD 4",
        car_type=IDS["ct"],
        status="cancelled",
        subtotal=20000,
        total=20000,
        currency="KZT",
        payment_status="unpaid",
        created_at=IN_RANGE,
    )
    _order(
        conn,
        oid=IDS["oe"],
        cw=IDS["cw"],
        box=IDS["box"],
        shift=IDS["shift"],
        number=5,
        plate="EEE 5",
        car_type=IDS["ct"],
        status="done",
        subtotal=99999,
        total=99999,
        currency="KZT",
        payment_status="paid",
        created_at=OUT_RANGE,
        started_at=OUT_RANGE,
        finished_at="2026-06-20 12:10:00+00",
    )
    # CW2 (USD) — one done order in range, for the currency-grouped rollup.
    _order(
        conn,
        oid=IDS["of"],
        cw=IDS["cw2"],
        box=IDS["box2"],
        shift=IDS["shift2"],
        number=1,
        plate="FFF 6",
        car_type=IDS["ct"],
        status="done",
        subtotal=10000,
        total=10000,
        currency="USD",
        payment_status="paid",
        created_at=IN_RANGE,
        started_at=IN_RANGE,
        finished_at="2026-06-15 12:20:00+00",
    )

    # Line items on the CW done orders (order A: s1×1; order B: s1×1 + s2×1).
    conn.execute(
        sa.text(
            "INSERT INTO order_services (order_id, service_id, unit_amount_minor, qty) VALUES"
            " (:oa, :s1, 30000, 1), (:ob, :s1, 30000, 1), (:ob, :s2, 20000, 1)"
        ),
        {"oa": IDS["oa"], "ob": IDS["ob"], "s1": IDS["s1"], "s2": IDS["s2"]},
    )
    # Washers: order A → w1 (full share); order B → w1 + w2 (half each).
    conn.execute(
        sa.text(
            "INSERT INTO order_washers (order_id, user_id, share_bps, earned_amount_minor) VALUES"
            " (:oa, :w1, 10000, 5000),"
            " (:ob, :w1, 5000, 4000), (:ob, :w2, 5000, 4000)"
        ),
        {"oa": IDS["oa"], "ob": IDS["ob"], "w1": IDS["w1"], "w2": IDS["w2"]},
    )
    # A single cash payment on order A (proves the method breakdown).
    conn.execute(
        sa.text(
            "INSERT INTO payments (order_id, car_wash_id, method, kind, amount_minor, currency)"
            " VALUES (:oa, :cw, 'cash'::payment_method, 'payment'::payment_kind, 30000, 'KZT')"
        ),
        {"oa": IDS["oa"], "cw": IDS["cw"]},
    )


@pytest.fixture(scope="module", autouse=True)
def _module_fixtures() -> Iterator[None]:
    engine = _sync_engine()
    with engine.begin() as conn:
        _setup(conn)
    yield
    with engine.begin() as conn:
        _teardown(conn)
    engine.dispose()


def _token(sub: uuid.UUID) -> str:
    now = int(time.time())
    payload = {"sub": str(sub), "aud": "authenticated", "iat": now, "exp": now + 3600}
    return jwt.encode(payload, settings.supabase_jwt_secret or "", algorithm="HS256")


def _h(sub: uuid.UUID, car_wash_id: uuid.UUID = IDS["cw"]) -> dict[str, str]:
    return {"Authorization": f"Bearer {_token(sub)}", "X-Car-Wash-Id": str(car_wash_id)}


def _get(path: str, sub: uuid.UUID, cw: uuid.UUID = IDS["cw"], **params: Any) -> dict[str, Any]:
    resp = client.get(path, params={"from": DAY, "to": DAY, **params}, headers=_h(sub, cw))
    return {"status_code": resp.status_code, "json": resp.json()}


# --- summary math -------------------------------------------------------------


def test_summary_headline_figures() -> None:
    body = _get("/stats/summary", IDS["owner"])["json"]
    assert body["currency"] == "KZT"
    assert body["revenue_minor"] == 120000  # 30000 + 50000 + 40000 (done, in range)
    assert body["orders"] == 3
    assert body["cars_washed"] == 3
    assert body["avg_ticket_minor"] == 40000
    assert body["cancelled"] == 1  # order D, excluded from revenue
    # Payment-status split of the done order totals.
    assert body["paid_minor"] == 30000
    assert body["unpaid_minor"] == 50000
    assert body["credit_minor"] == 40000
    # avg(1800, 3000, 3600) started→finished.
    assert body["avg_duration_seconds"] == 2800


def test_summary_payment_method_breakdown() -> None:
    body = _get("/stats/summary", IDS["owner"])["json"]
    assert body["payments"] == {
        "cash_minor": 30000,
        "card_minor": 0,
        "transfer_minor": 0,
        "bonus_minor": 0,
    }


def test_summary_excludes_out_of_range_order() -> None:
    # Order E (2026-06-20, total 99999) must never leak into the 06-15 window.
    body = _get("/stats/summary", IDS["owner"])["json"]
    assert body["revenue_minor"] == 120000 and 99999 not in (body["revenue_minor"],)


# --- breakdowns ---------------------------------------------------------------


def test_by_service_counts_and_revenue() -> None:
    items = _get("/stats/by-service", IDS["owner"])["json"]["items"]
    by_id = {i["id"]: i for i in items}
    assert by_id[str(IDS["s1"])]["count"] == 2  # order A + order B
    assert by_id[str(IDS["s1"])]["revenue_minor"] == 60000
    assert by_id[str(IDS["s2"])]["count"] == 1
    assert by_id[str(IDS["s2"])]["revenue_minor"] == 20000


def test_by_package_counts_order_total() -> None:
    items = _get("/stats/by-package", IDS["owner"])["json"]["items"]
    assert len(items) == 1
    assert items[0]["id"] == str(IDS["pk1"])
    assert items[0]["count"] == 1 and items[0]["revenue_minor"] == 40000


def test_by_car_type_counts_and_revenue() -> None:
    by_id = {i["id"]: i for i in _get("/stats/by-car-type", IDS["owner"])["json"]["items"]}
    assert by_id[str(IDS["ct"])]["count"] == 2  # A + B
    assert by_id[str(IDS["ct"])]["revenue_minor"] == 80000
    assert by_id[str(IDS["ct2"])]["count"] == 1  # C
    assert by_id[str(IDS["ct2"])]["revenue_minor"] == 40000


def test_by_washer_share_weighted_revenue_and_earnings() -> None:
    by_id = {i["user_id"]: i for i in _get("/stats/by-washer", IDS["owner"])["json"]["items"]}
    w1 = by_id[str(IDS["w1"])]
    assert w1["name"] == "Ivan Petrov"
    assert w1["orders"] == 2  # A + B
    assert w1["revenue_minor"] == 55000  # 30000 (A full) + 25000 (B half)
    assert w1["earned_minor"] == 9000  # 5000 + 4000
    w2 = by_id[str(IDS["w2"])]
    assert w2["orders"] == 1 and w2["revenue_minor"] == 25000 and w2["earned_minor"] == 4000


def test_timeseries_day_bucket_and_load_matrix() -> None:
    body = _get("/stats/timeseries", IDS["owner"], bucket="day")["json"]
    assert len(body["points"]) == 1
    assert body["points"][0]["revenue_minor"] == 120000
    assert body["points"][0]["orders"] == 3
    # 2026-06-15 is a Monday (Postgres DOW=1); 12:00Z is 17:00 in Asia/Almaty.
    cell = next(c for c in body["load"] if c["dow"] == 1 and c["hour"] == 17)
    assert cell["orders"] == 3


# --- organization rollup ------------------------------------------------------


def test_org_summary_rows_and_currency_grouped_totals() -> None:
    body = _get("/stats/org-summary", IDS["owner"])["json"]
    washes = {w["car_wash_id"]: w for w in body["washes"]}
    kzt = washes[str(IDS["cw"])]
    assert kzt["currency"] == "KZT" and kzt["revenue_minor"] == 120000
    assert kzt["orders"] == 3 and kzt["cars_washed"] == 3 and kzt["cancelled"] == 1
    usd = washes[str(IDS["cw2"])]
    assert usd["currency"] == "USD" and usd["revenue_minor"] == 10000 and usd["orders"] == 1

    # Totals are grouped by currency — never summed across KZT and USD.
    totals = {t["currency"]: t for t in body["totals"]}
    assert totals["KZT"]["revenue_minor"] == 120000 and totals["KZT"]["orders"] == 3
    assert totals["USD"]["revenue_minor"] == 10000 and totals["USD"]["orders"] == 1


# --- capability gating & tenant isolation -------------------------------------


def test_manager_can_view_own_wash_summary() -> None:
    assert _get("/stats/summary", IDS["manager"])["status_code"] == 200


def test_manager_cannot_view_org_rollup() -> None:
    # A manager holds stats.view but not stats.view_org.
    assert _get("/stats/org-summary", IDS["manager"])["status_code"] == 403


def test_washer_has_no_stats_access() -> None:
    assert _get("/stats/summary", IDS["washer"])["status_code"] == 403
    assert _get("/stats/by-service", IDS["washer"])["status_code"] == 403


def test_manager_cannot_target_other_wash_in_org() -> None:
    # The manager's membership is scoped to CW; requesting CW2 is forbidden.
    assert _get("/stats/summary", IDS["manager"], cw=IDS["cw2"])["status_code"] == 403


def test_cross_org_owner_is_denied() -> None:
    # owner2 belongs to a different org and cannot resolve CW at all.
    assert _get("/stats/summary", IDS["owner2"])["status_code"] == 403

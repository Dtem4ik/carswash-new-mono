"""Statistics & dashboard aggregation (Phase 5).

Per-car-wash analytics, gated by capability ``stats.view`` (manager / org_admin /
owner): revenue, order and car counts, average ticket, the paid/unpaid/credit
split, the payment-method breakdown, cancellations, average wash duration, and the
by-service / by-package / by-washer / by-car-type / timeseries cuts. A manager is
scoped to their single active car wash (``X-Car-Wash-Id``); an owner drills into
any wash they can see.

The organization rollup (``stats.view_org`` → org_admin / owner only) returns one
row per accessible car wash — **each with its own currency** — plus network totals
**grouped by currency** (the model allows washes in different currencies, so a
total is never summed across them). Each wash evaluates the same local date range
in its own timezone.

Money is BIGINT minor units; currency is snapshotted on the order. Date ranges are
half-open ``[from 00:00, (to+1) 00:00)`` interpreted in the **car wash's IANA
timezone**. Timeseries buckets and the day-of-week × hour load matrix are likewise
computed in the wash timezone. Aggregations run as GROUP BY queries (no N+1) and,
by default, over ``done`` orders; cancellations are surfaced separately.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Sequence
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import Numeric, Text, and_, case, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.auth.capabilities import Capability
from app.auth.guards import active_car_wash, require_capability
from app.auth.tenancy import CarWashRef, TenantContext, get_tenant_context
from app.deps import get_session
from app.models.catalog import CarType, Package, Service
from app.models.enums import OrderPaymentStatus, OrderStatus, PaymentKind, PaymentMethod
from app.models.operations import (
    Order,
    OrderService,
    OrderWasher,
    Payment,
)
from app.models.tenancy import Profile

router = APIRouter(prefix="/stats", tags=["stats"])

_view = require_capability(Capability.STATS_VIEW)
_view_org = require_capability(Capability.STATS_VIEW_ORG)


# --- time-range helpers -------------------------------------------------------


def _today_in(tz_name: str) -> datetime.date:
    return datetime.datetime.now(ZoneInfo(tz_name)).date()


def _utc_bounds(
    from_date: datetime.date, to_date: datetime.date, tz_name: str
) -> tuple[datetime.datetime, datetime.datetime]:
    """Half-open ``[from 00:00, (to+1) 00:00)`` in ``tz_name``, expressed in UTC.

    The range is inclusive of ``to`` (its whole local day is covered) because the
    upper bound is the start of the following local day and the filter is ``<``.
    """
    tz = ZoneInfo(tz_name)
    start_local = datetime.datetime.combine(from_date, datetime.time.min, tzinfo=tz)
    end_local = datetime.datetime.combine(
        to_date + datetime.timedelta(days=1), datetime.time.min, tzinfo=tz
    )
    return start_local.astimezone(datetime.UTC), end_local.astimezone(datetime.UTC)


def _resolve_range(
    ctx: TenantContext, from_: datetime.date | None, to: datetime.date | None
) -> tuple[CarWashRef, datetime.date, datetime.date, datetime.datetime, datetime.datetime]:
    """The active car wash + resolved local date range + its UTC bounds.

    Both dates default to *today* in the wash timezone (a single-day report).
    """
    car_wash_id = active_car_wash(ctx)
    wash = next(cw for cw in ctx.car_washes if cw.id == car_wash_id)
    today = _today_in(wash.timezone)
    from_date = from_ or today
    to_date = to or today
    start_utc, end_utc = _utc_bounds(from_date, to_date, wash.timezone)
    return wash, from_date, to_date, start_utc, end_utc


def _in_range(
    car_wash_id: uuid.UUID, start: datetime.datetime, end: datetime.datetime
) -> list[ColumnElement[bool]]:
    """Shared WHERE terms: this wash, created within the half-open UTC range."""
    return [
        Order.car_wash_id == car_wash_id,
        Order.created_at >= start,
        Order.created_at < end,
    ]


def _vehicle_key() -> ColumnElement[str]:
    """A stable per-vehicle key: the registered link id, else the walk-in plate."""
    return func.coalesce(cast(Order.client_car_id, Text), Order.plate)


# --- schemas ------------------------------------------------------------------


class MethodBreakdown(BaseModel):
    """Net payments (payment − refund) by tender, in minor units."""

    cash_minor: int
    card_minor: int
    transfer_minor: int
    bonus_minor: int


class StatsSummary(BaseModel):
    currency: str
    from_: datetime.date = Field(serialization_alias="from")
    to: datetime.date
    revenue_minor: int
    orders: int
    cars_washed: int
    avg_ticket_minor: int
    cancelled: int
    # Order totals grouped by their payment status (done orders only).
    paid_minor: int
    unpaid_minor: int
    credit_minor: int
    payments: MethodBreakdown
    # Average started→finished duration over done orders that carry both stamps.
    avg_duration_seconds: int | None

    model_config = {"populate_by_name": True}


class NamedCount(BaseModel):
    """A catalog/entity row: how many times it sold and the revenue it drove."""

    id: uuid.UUID
    name: str | None
    count: int
    revenue_minor: int


class WasherStat(BaseModel):
    user_id: uuid.UUID
    name: str | None
    orders: int
    # Share-weighted revenue: Σ order.total × share_bps ÷ 10000 (minor units).
    revenue_minor: int
    earned_minor: int


class CollectionOut(BaseModel):
    currency: str
    from_: datetime.date = Field(serialization_alias="from")
    to: datetime.date
    items: list[NamedCount]

    model_config = {"populate_by_name": True}


class WasherCollectionOut(BaseModel):
    currency: str
    from_: datetime.date = Field(serialization_alias="from")
    to: datetime.date
    items: list[WasherStat]

    model_config = {"populate_by_name": True}


class TimeseriesPoint(BaseModel):
    # Start of the bucket as local wall time in the wash timezone (no offset).
    bucket: datetime.datetime
    revenue_minor: int
    orders: int


class LoadCell(BaseModel):
    # Postgres DOW: 0=Sunday … 6=Saturday, and the local hour 0–23.
    dow: int
    hour: int
    orders: int


class TimeseriesOut(BaseModel):
    currency: str
    bucket: str
    from_: datetime.date = Field(serialization_alias="from")
    to: datetime.date
    points: list[TimeseriesPoint]
    load: list[LoadCell]

    model_config = {"populate_by_name": True}


class OrgWashRow(BaseModel):
    car_wash_id: uuid.UUID
    name: str
    currency: str
    revenue_minor: int
    orders: int
    cars_washed: int
    avg_ticket_minor: int
    cancelled: int


class CurrencyTotal(BaseModel):
    currency: str
    revenue_minor: int
    orders: int
    cars_washed: int


class OrgSummary(BaseModel):
    from_: datetime.date = Field(serialization_alias="from")
    to: datetime.date
    washes: list[OrgWashRow]
    # Network totals GROUPED BY currency — never summed across currencies.
    totals: list[CurrencyTotal]

    model_config = {"populate_by_name": True}


# --- summary ------------------------------------------------------------------


async def _method_breakdown(
    session: AsyncSession, car_wash_id: uuid.UUID, start: datetime.datetime, end: datetime.datetime
) -> MethodBreakdown:
    """Net cash/card/transfer/bonus over done orders created in the range."""
    signed = func.sum(
        func.coalesce(Payment.amount_minor, 0)
        * case((Payment.kind == PaymentKind.refund, -1), else_=1)
    )
    rows = (
        await session.execute(
            select(Payment.method, signed)
            .join(Order, Order.id == Payment.order_id)
            .where(
                Order.car_wash_id == car_wash_id,
                Order.status == OrderStatus.done,
                Order.created_at >= start,
                Order.created_at < end,
            )
            .group_by(Payment.method)
        )
    ).all()
    by_method = {method: int(total or 0) for method, total in rows}
    return MethodBreakdown(
        cash_minor=by_method.get(PaymentMethod.cash, 0),
        card_minor=by_method.get(PaymentMethod.card, 0),
        transfer_minor=by_method.get(PaymentMethod.transfer, 0),
        bonus_minor=by_method.get(PaymentMethod.bonus, 0),
    )


@router.get("/summary", response_model=StatsSummary, dependencies=[Depends(_view)])
async def summary(
    from_: datetime.date | None = Query(default=None, alias="from"),
    to: datetime.date | None = Query(default=None),
    ctx: TenantContext = Depends(get_tenant_context),
    session: AsyncSession = Depends(get_session),
) -> StatsSummary:
    wash, from_date, to_date, start, end = _resolve_range(ctx, from_, to)
    done = [Order.status == OrderStatus.done, *_in_range(wash.id, start, end)]

    # One pass over done orders for the headline figures + payment-status split.
    agg = (
        await session.execute(
            select(
                func.count(Order.id),
                func.coalesce(func.sum(Order.total_minor), 0),
                func.count(func.distinct(_vehicle_key())),
                func.coalesce(
                    func.sum(
                        case(
                            (Order.payment_status == OrderPaymentStatus.paid, Order.total_minor),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                Order.payment_status.in_(
                                    (OrderPaymentStatus.unpaid, OrderPaymentStatus.partial)
                                ),
                                Order.total_minor,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (Order.payment_status == OrderPaymentStatus.credit, Order.total_minor),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.avg(func.extract("epoch", Order.finished_at - Order.started_at)).filter(
                    Order.started_at.isnot(None), Order.finished_at.isnot(None)
                ),
            ).where(*done)
        )
    ).one()

    orders_count = int(agg[0])
    revenue = int(agg[1])
    cars_washed = int(agg[2])
    paid_minor = int(agg[3])
    unpaid_minor = int(agg[4])
    credit_minor = int(agg[5])
    avg_duration = int(agg[6]) if agg[6] is not None else None

    cancelled = (
        await session.execute(
            select(func.count(Order.id)).where(
                Order.status == OrderStatus.cancelled, *_in_range(wash.id, start, end)
            )
        )
    ).scalar_one()

    payments = await _method_breakdown(session, wash.id, start, end)

    return StatsSummary(
        currency=wash.currency,
        from_=from_date,
        to=to_date,
        revenue_minor=revenue,
        orders=orders_count,
        cars_washed=cars_washed,
        avg_ticket_minor=revenue // orders_count if orders_count else 0,
        cancelled=int(cancelled),
        paid_minor=paid_minor,
        unpaid_minor=unpaid_minor,
        credit_minor=credit_minor,
        payments=payments,
        avg_duration_seconds=avg_duration,
    )


# --- breakdowns ---------------------------------------------------------------


@router.get("/by-service", response_model=CollectionOut, dependencies=[Depends(_view)])
async def by_service(
    from_: datetime.date | None = Query(default=None, alias="from"),
    to: datetime.date | None = Query(default=None),
    ctx: TenantContext = Depends(get_tenant_context),
    session: AsyncSession = Depends(get_session),
) -> CollectionOut:
    wash, from_date, to_date, start, end = _resolve_range(ctx, from_, to)
    rows = (
        await session.execute(
            select(
                Service.id,
                Service.name,
                func.coalesce(func.sum(OrderService.qty), 0),
                func.coalesce(func.sum(OrderService.unit_amount_minor * OrderService.qty), 0),
            )
            .join(Order, Order.id == OrderService.order_id)
            .join(Service, Service.id == OrderService.service_id)
            .where(Order.status == OrderStatus.done, *_in_range(wash.id, start, end))
            .group_by(Service.id, Service.name)
            .order_by(func.sum(OrderService.unit_amount_minor * OrderService.qty).desc())
        )
    ).all()
    return CollectionOut(
        currency=wash.currency,
        from_=from_date,
        to=to_date,
        items=[
            NamedCount(id=sid, name=name, count=int(count), revenue_minor=int(revenue))
            for sid, name, count, revenue in rows
        ],
    )


@router.get("/by-package", response_model=CollectionOut, dependencies=[Depends(_view)])
async def by_package(
    from_: datetime.date | None = Query(default=None, alias="from"),
    to: datetime.date | None = Query(default=None),
    ctx: TenantContext = Depends(get_tenant_context),
    session: AsyncSession = Depends(get_session),
) -> CollectionOut:
    wash, from_date, to_date, start, end = _resolve_range(ctx, from_, to)
    # Revenue is attributed to the order that featured the package (there is no
    # separate package line — the package price is folded into the subtotal).
    rows = (
        await session.execute(
            select(
                Package.id,
                Package.name,
                func.count(Order.id),
                func.coalesce(func.sum(Order.total_minor), 0),
            )
            .join(Package, Package.id == Order.package_id)
            .where(
                Order.status == OrderStatus.done,
                Order.package_id.isnot(None),
                *_in_range(wash.id, start, end),
            )
            .group_by(Package.id, Package.name)
            .order_by(func.sum(Order.total_minor).desc())
        )
    ).all()
    return CollectionOut(
        currency=wash.currency,
        from_=from_date,
        to=to_date,
        items=[
            NamedCount(id=pid, name=name, count=int(count), revenue_minor=int(revenue))
            for pid, name, count, revenue in rows
        ],
    )


@router.get("/by-car-type", response_model=CollectionOut, dependencies=[Depends(_view)])
async def by_car_type(
    from_: datetime.date | None = Query(default=None, alias="from"),
    to: datetime.date | None = Query(default=None),
    ctx: TenantContext = Depends(get_tenant_context),
    session: AsyncSession = Depends(get_session),
) -> CollectionOut:
    wash, from_date, to_date, start, end = _resolve_range(ctx, from_, to)
    rows = (
        await session.execute(
            select(
                CarType.id,
                CarType.name,
                func.count(Order.id),
                func.coalesce(func.sum(Order.total_minor), 0),
            )
            .join(CarType, CarType.id == Order.car_type_id)
            .where(Order.status == OrderStatus.done, *_in_range(wash.id, start, end))
            .group_by(CarType.id, CarType.name)
            .order_by(func.sum(Order.total_minor).desc())
        )
    ).all()
    return CollectionOut(
        currency=wash.currency,
        from_=from_date,
        to=to_date,
        items=[
            NamedCount(id=cid, name=name, count=int(count), revenue_minor=int(revenue))
            for cid, name, count, revenue in rows
        ],
    )


@router.get("/by-washer", response_model=WasherCollectionOut, dependencies=[Depends(_view)])
async def by_washer(
    from_: datetime.date | None = Query(default=None, alias="from"),
    to: datetime.date | None = Query(default=None),
    ctx: TenantContext = Depends(get_tenant_context),
    session: AsyncSession = Depends(get_session),
) -> WasherCollectionOut:
    wash, from_date, to_date, start, end = _resolve_range(ctx, from_, to)
    # Share-weighted revenue: each washer's basis-point slice of the order total.
    weighted = func.sum(cast(Order.total_minor * OrderWasher.share_bps, Numeric) / 10000)
    rows = (
        await session.execute(
            select(
                OrderWasher.user_id,
                Profile.full_name,
                func.count(Order.id),
                func.coalesce(weighted, 0),
                func.coalesce(func.sum(OrderWasher.earned_amount_minor), 0),
            )
            .join(Order, Order.id == OrderWasher.order_id)
            .join(Profile, Profile.id == OrderWasher.user_id, isouter=True)
            .where(Order.status == OrderStatus.done, *_in_range(wash.id, start, end))
            .group_by(OrderWasher.user_id, Profile.full_name)
            .order_by(func.coalesce(weighted, 0).desc())
        )
    ).all()
    return WasherCollectionOut(
        currency=wash.currency,
        from_=from_date,
        to=to_date,
        items=[
            WasherStat(
                user_id=uid,
                name=name,
                orders=int(orders),
                revenue_minor=int(revenue),
                earned_minor=int(earned),
            )
            for uid, name, orders, revenue, earned in rows
        ],
    )


# --- timeseries + load matrix -------------------------------------------------


@router.get("/timeseries", response_model=TimeseriesOut, dependencies=[Depends(_view)])
async def timeseries(
    bucket: str = Query(default="day", pattern="^(day|hour)$"),
    from_: datetime.date | None = Query(default=None, alias="from"),
    to: datetime.date | None = Query(default=None),
    ctx: TenantContext = Depends(get_tenant_context),
    session: AsyncSession = Depends(get_session),
) -> TimeseriesOut:
    wash, from_date, to_date, start, end = _resolve_range(ctx, from_, to)
    # Bucket by local wall time in the wash timezone (created_at AT TIME ZONE tz).
    local = func.timezone(wash.timezone, Order.created_at)
    trunc = func.date_trunc(bucket, local)

    point_rows = (
        await session.execute(
            select(
                trunc.label("bucket"),
                func.coalesce(func.sum(Order.total_minor), 0),
                func.count(Order.id),
            )
            .where(Order.status == OrderStatus.done, *_in_range(wash.id, start, end))
            .group_by(trunc)
            .order_by(trunc)
        )
    ).all()

    dow = func.extract("dow", local)
    hour = func.extract("hour", local)
    load_rows = (
        await session.execute(
            select(dow, hour, func.count(Order.id))
            .where(Order.status == OrderStatus.done, *_in_range(wash.id, start, end))
            .group_by(dow, hour)
            .order_by(dow, hour)
        )
    ).all()

    return TimeseriesOut(
        currency=wash.currency,
        bucket=bucket,
        from_=from_date,
        to=to_date,
        points=[
            TimeseriesPoint(bucket=b, revenue_minor=int(revenue), orders=int(count))
            for b, revenue, count in point_rows
        ],
        load=[LoadCell(dow=int(d), hour=int(h), orders=int(count)) for d, h, count in load_rows],
    )


# --- organization rollup ------------------------------------------------------


async def _org_rollup(
    session: AsyncSession,
    washes: Sequence[CarWashRef],
    from_date: datetime.date,
    to_date: datetime.date,
) -> tuple[list[OrgWashRow], list[CurrencyTotal]]:
    # Per-wash UTC bounds (each wash interprets the date range in its own tz).
    bounds = {cw.id: _utc_bounds(from_date, to_date, cw.timezone) for cw in washes}
    scope = or_(
        *[
            and_(
                Order.car_wash_id == cw.id,
                Order.created_at >= bounds[cw.id][0],
                Order.created_at < bounds[cw.id][1],
            )
            for cw in washes
        ]
    )

    done_rows = (
        await session.execute(
            select(
                Order.car_wash_id,
                func.count(Order.id),
                func.coalesce(func.sum(Order.total_minor), 0),
                func.count(func.distinct(_vehicle_key())),
            )
            .where(Order.status == OrderStatus.done, scope)
            .group_by(Order.car_wash_id)
        )
    ).all()
    cancelled_rows = (
        await session.execute(
            select(Order.car_wash_id, func.count(Order.id))
            .where(Order.status == OrderStatus.cancelled, scope)
            .group_by(Order.car_wash_id)
        )
    ).all()

    done_by_wash = {cw_id: (int(c), int(rev), int(cars)) for cw_id, c, rev, cars in done_rows}
    cancelled_by_wash = {cw_id: int(c) for cw_id, c in cancelled_rows}

    rows: list[OrgWashRow] = []
    totals: dict[str, CurrencyTotal] = {}
    for cw in washes:
        orders_count, revenue, cars = done_by_wash.get(cw.id, (0, 0, 0))
        rows.append(
            OrgWashRow(
                car_wash_id=cw.id,
                name=cw.name,
                currency=cw.currency,
                revenue_minor=revenue,
                orders=orders_count,
                cars_washed=cars,
                avg_ticket_minor=revenue // orders_count if orders_count else 0,
                cancelled=cancelled_by_wash.get(cw.id, 0),
            )
        )
        bucket = totals.setdefault(
            cw.currency,
            CurrencyTotal(currency=cw.currency, revenue_minor=0, orders=0, cars_washed=0),
        )
        bucket.revenue_minor += revenue
        bucket.orders += orders_count
        bucket.cars_washed += cars

    return rows, sorted(totals.values(), key=lambda t: t.currency)


@router.get("/org-summary", response_model=OrgSummary, dependencies=[Depends(_view_org)])
async def org_summary(
    from_: datetime.date | None = Query(default=None, alias="from"),
    to: datetime.date | None = Query(default=None),
    ctx: TenantContext = Depends(get_tenant_context),
    session: AsyncSession = Depends(get_session),
) -> OrgSummary:
    washes = ctx.car_washes
    # Default the range to today in the first wash's timezone (a sensible anchor);
    # each wash still evaluates the same local dates in its own timezone below.
    anchor_tz = washes[0].timezone if washes else "UTC"
    today = _today_in(anchor_tz)
    from_date = from_ or today
    to_date = to or today

    rows, totals = await _org_rollup(session, washes, from_date, to_date)
    return OrgSummary(from_=from_date, to=to_date, washes=rows, totals=totals)

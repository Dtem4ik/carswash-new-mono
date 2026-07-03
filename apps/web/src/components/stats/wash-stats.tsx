"use client";

import { useLocale, useTranslations } from "next-intl";
import { BarBreakdownChart } from "@/components/stats/bar-breakdown-chart";
import { ChartCard } from "@/components/stats/chart-card";
import { LoadHeatmap } from "@/components/stats/load-heatmap";
import { PaymentSplitChart } from "@/components/stats/payment-split-chart";
import { RevenueTimeseriesChart } from "@/components/stats/revenue-timeseries-chart";
import { StatTile } from "@/components/stats/stat-tile";
import {
  StatsEmpty,
  StatsError,
  StatsSkeleton,
} from "@/components/stats/stats-states";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useStatsBreakdown,
  useStatsByWasher,
  useStatsSummary,
  useStatsTimeseries,
} from "@/hooks/use-stats";
import { useFormatters } from "@/lib/format";
import {
  cashlessMinor,
  type DateRange,
  isEmptySummary,
  splitDuration,
} from "@/lib/stats";

/**
 * The single-car-wash dashboard: headline tiles plus the revenue/orders
 * timeseries, payment-method split, top services, by-washer revenue, and the
 * weekday × hour load heatmap. Loading, empty, and error states all follow
 * docs/UI.md. Money/time are formatted at the edge with the wash currency +
 * timezone; the API interprets the range in that timezone.
 */
export function WashStats({
  carWashId,
  currency,
  range,
}: {
  carWashId: string;
  currency: string;
  range: DateRange;
}) {
  const t = useTranslations("stats");
  const tCharts = useTranslations("stats.charts");
  const locale = useLocale();
  const { money } = useFormatters();
  const bucket: "day" | "hour" = range.from === range.to ? "hour" : "day";

  const summary = useStatsSummary(carWashId, range);
  const timeseries = useStatsTimeseries(carWashId, range, bucket);
  const byService = useStatsBreakdown(carWashId, range, "by-service");
  const byWasher = useStatsByWasher(carWashId, range);

  function retryAll() {
    summary.refetch();
    timeseries.refetch();
    byService.refetch();
    byWasher.refetch();
  }

  if (summary.isPending) return <StatsSkeleton />;
  if (summary.isError)
    return <StatsError error={summary.error} onRetry={retryAll} />;

  const s = summary.data;
  if (isEmptySummary(s)) return <StatsEmpty />;

  const duration = formatDuration(s.avg_duration_seconds, t);

  const serviceRows = (byService.data?.items ?? []).map((i) => ({
    label: i.name ?? "—",
    value: i.revenue_minor,
  }));
  const washerRows = (byWasher.data?.items ?? []).map((i) => ({
    label: i.name ?? t("charts.earned"),
    value: i.revenue_minor,
  }));

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label={t("tiles.revenue")}
          value={money(s.revenue_minor, currency)}
          note={t("tiles.paidNote", {
            paid: money(s.paid_minor, currency),
            unpaid: money(s.unpaid_minor, currency),
            credit: money(s.credit_minor, currency),
          })}
          accent
        />
        <StatTile
          label={t("tiles.orders")}
          value={s.orders.toLocaleString(locale)}
          note={t("tiles.cancelledNote", { count: s.cancelled })}
        />
        <StatTile
          label={t("tiles.cars")}
          value={s.cars_washed.toLocaleString(locale)}
        />
        <StatTile
          label={t("tiles.avgTicket")}
          value={money(s.avg_ticket_minor, currency)}
        />
        <StatTile
          label={t("tiles.cashSplit")}
          value={money(s.payments.cash_minor, currency)}
          note={`${t("tiles.cashless")} ${money(cashlessMinor(s.payments), currency)}`}
        />
        <StatTile label={t("tiles.avgDuration")} value={duration} />
      </div>

      <ChartCard
        title={tCharts("revenueOrders")}
        isEmpty={
          !timeseries.isPending && (timeseries.data?.points.length ?? 0) === 0
        }
        emptyLabel={tCharts("noData")}
      >
        {timeseries.data ? (
          <RevenueTimeseriesChart data={timeseries.data} bucket={bucket} />
        ) : (
          <Skeleton className="h-64 w-full" />
        )}
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title={tCharts("paymentSplit")}
          isEmpty={cashlessMinor(s.payments) + s.payments.cash_minor === 0}
          emptyLabel={tCharts("noData")}
        >
          <PaymentSplitChart data={s.payments} currency={currency} />
        </ChartCard>

        <ChartCard
          title={tCharts("byService")}
          isEmpty={!byService.isPending && serviceRows.length === 0}
          emptyLabel={tCharts("noData")}
        >
          {byService.data ? (
            <BarBreakdownChart
              rows={serviceRows}
              currency={currency}
              seriesName={tCharts("revenue")}
            />
          ) : (
            <Skeleton className="h-56 w-full" />
          )}
        </ChartCard>
      </div>

      <ChartCard
        title={tCharts("byWasher")}
        isEmpty={!byWasher.isPending && washerRows.length === 0}
        emptyLabel={tCharts("noData")}
      >
        {byWasher.data ? (
          <BarBreakdownChart
            rows={washerRows}
            currency={currency}
            seriesName={tCharts("revenue")}
          />
        ) : (
          <Skeleton className="h-56 w-full" />
        )}
      </ChartCard>

      <ChartCard
        title={tCharts("load")}
        description={tCharts("loadHint")}
        isEmpty={
          !timeseries.isPending && (timeseries.data?.load.length ?? 0) === 0
        }
        emptyLabel={tCharts("noData")}
      >
        {timeseries.data ? (
          <LoadHeatmap load={timeseries.data.load} />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </ChartCard>
    </div>
  );
}

/** Format an average duration in seconds via the localized duration messages. */
function formatDuration(
  seconds: number | null | undefined,
  t: ReturnType<typeof useTranslations<"stats">>,
): string {
  if (seconds == null) return t("duration.none");
  const { hours, minutes, seconds: s } = splitDuration(seconds);
  if (hours > 0) return t("duration.hm", { hours, minutes });
  if (minutes > 0) return t("duration.m", { minutes });
  return t("duration.s", { seconds: s });
}

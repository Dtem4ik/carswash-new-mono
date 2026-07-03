"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  CHART_COLORS,
  ChartTooltip,
} from "@/components/stats/chart-primitives";
import { currencyMinorFactor, formatMoney } from "@/lib/format";
import type { TimeseriesOut } from "@/lib/stats";

/** Parse a naive local bucket ("YYYY-MM-DDTHH:mm:ss") as a UTC wall-clock time. */
function bucketDate(bucket: string): Date {
  return new Date(bucket.endsWith("Z") ? bucket : `${bucket}Z`);
}

/**
 * Revenue (line, left axis) and order count (bars, right axis) over time, bucketed
 * in the car wash timezone by the API. A ComposedChart keeps both series on one
 * plot; the bucket already carries local wall time, so labels are formatted in UTC
 * to preserve it regardless of the viewer's timezone.
 */
export function RevenueTimeseriesChart({
  data,
  bucket,
}: {
  data: TimeseriesOut;
  bucket: "day" | "hour";
}) {
  const t = useTranslations("stats.charts");
  const locale = useLocale();
  const { currency } = data;
  const factor = currencyMinorFactor(currency, locale);

  const labelOpts: Intl.DateTimeFormatOptions =
    bucket === "hour"
      ? { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }
      : { day: "numeric", month: "short", timeZone: "UTC" };
  const fmtLabel = (bucketStr: string) =>
    new Intl.DateTimeFormat(locale, labelOpts).format(bucketDate(bucketStr));

  const compactMoney = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  });

  const revenueName = t("revenue");
  const ordersName = t("orders");
  const rows = data.points.map((p) => ({
    bucket: p.bucket,
    label: fmtLabel(p.bucket),
    revenue: p.revenue_minor,
    orders: p.orders,
  }));

  return (
    <ResponsiveContainer width="100%" height={256}>
      <ComposedChart
        data={rows}
        margin={{ top: 8, right: 8, bottom: 0, left: 8 }}
      >
        <CartesianGrid
          vertical={false}
          stroke={CHART_COLORS.grid}
          strokeDasharray="3 3"
        />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tick={{ fill: CHART_COLORS.axis, fontSize: 12 }}
          minTickGap={16}
        />
        <YAxis
          yAxisId="revenue"
          tickLine={false}
          axisLine={false}
          width={64}
          tick={{ fill: CHART_COLORS.axis, fontSize: 12 }}
          tickFormatter={(v: number) => compactMoney.format(v / factor)}
        />
        <YAxis
          yAxisId="orders"
          orientation="right"
          allowDecimals={false}
          tickLine={false}
          axisLine={false}
          width={32}
          tick={{ fill: CHART_COLORS.axis, fontSize: 12 }}
        />
        <Tooltip
          cursor={{ fill: CHART_COLORS.grid, opacity: 0.4 }}
          content={
            <ChartTooltip
              formatter={(value, name) =>
                name === revenueName
                  ? formatMoney(value, currency, locale)
                  : value
              }
            />
          }
        />
        <Bar
          yAxisId="orders"
          dataKey="orders"
          name={ordersName}
          fill={CHART_COLORS.orders}
          radius={[4, 4, 0, 0]}
          maxBarSize={40}
        />
        <Line
          yAxisId="revenue"
          type="monotone"
          dataKey="revenue"
          name={revenueName}
          stroke={CHART_COLORS.revenue}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4 }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

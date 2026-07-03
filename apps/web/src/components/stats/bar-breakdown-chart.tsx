"use client";

import { useLocale } from "next-intl";
import {
  Bar,
  BarChart,
  Cell,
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

export interface BarRow {
  label: string;
  value: number;
}

/**
 * A ranked horizontal bar chart — reused for by-service and by-washer revenue.
 * Rows arrive pre-sorted from the API; each bar takes a distinct series hue so a
 * short list still reads as a palette rather than a single block. Values are
 * money in minor units, formatted at the edge for ticks and the tooltip.
 */
export function BarBreakdownChart({
  rows,
  currency,
  seriesName,
}: {
  rows: BarRow[];
  currency: string;
  seriesName: string;
}) {
  const locale = useLocale();
  const factor = currencyMinorFactor(currency, locale);
  const compactMoney = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  });
  // Height grows with the number of bars so labels never crowd.
  const height = Math.max(160, rows.length * 44 + 24);

  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        layout="vertical"
        data={rows}
        margin={{ top: 4, right: 12, bottom: 4, left: 8 }}
      >
        <XAxis
          type="number"
          tickLine={false}
          axisLine={false}
          tick={{ fill: CHART_COLORS.axis, fontSize: 12 }}
          tickFormatter={(v: number) => compactMoney.format(v / factor)}
        />
        <YAxis
          type="category"
          dataKey="label"
          width={120}
          tickLine={false}
          axisLine={false}
          tick={{ fill: CHART_COLORS.axis, fontSize: 12 }}
        />
        <Tooltip
          cursor={{ fill: CHART_COLORS.grid, opacity: 0.4 }}
          content={
            <ChartTooltip
              formatter={(value) => formatMoney(value, currency, locale)}
            />
          }
        />
        <Bar dataKey="value" name={seriesName} radius={[0, 4, 4, 0]}>
          {rows.map((row, index) => (
            <Cell
              key={row.label}
              fill={CHART_COLORS.series[index % CHART_COLORS.series.length]}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

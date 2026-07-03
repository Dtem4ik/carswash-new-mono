"use client";

import { useLocale, useTranslations } from "next-intl";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import {
  CHART_COLORS,
  ChartTooltip,
} from "@/components/stats/chart-primitives";
import { formatMoney } from "@/lib/format";
import type { MethodBreakdown } from "@/lib/stats";

type Method = keyof typeof CHART_COLORS.payment;

const METHODS: readonly Method[] = ["cash", "card", "transfer", "bonus"];

/**
 * Net payments by tender as a donut, with a legend carrying the exact figure per
 * method (the donut shows proportion; the legend carries the number). Zero-value
 * tenders are dropped so the ring reflects only what was actually collected.
 */
export function PaymentSplitChart({
  data,
  currency,
}: {
  data: MethodBreakdown;
  currency: string;
}) {
  const t = useTranslations("paymentMethod");
  const locale = useLocale();

  const rows = METHODS.map((method) => ({
    method,
    name: t(method),
    value: data[`${method}_minor`],
    color: CHART_COLORS.payment[method],
  })).filter((row) => row.value > 0);

  return (
    <div className="grid gap-4 sm:grid-cols-2 sm:items-center">
      <ResponsiveContainer width="100%" height={200}>
        <PieChart>
          <Pie
            data={rows}
            dataKey="value"
            nameKey="name"
            innerRadius={52}
            outerRadius={80}
            paddingAngle={2}
            strokeWidth={0}
          >
            {rows.map((row) => (
              <Cell key={row.method} fill={row.color} />
            ))}
          </Pie>
          <Tooltip
            content={
              <ChartTooltip
                formatter={(value) => formatMoney(value, currency, locale)}
              />
            }
          />
        </PieChart>
      </ResponsiveContainer>
      <ul className="space-y-2">
        {rows.map((row) => (
          <li
            key={row.method}
            className="flex items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2 text-sm">
              <span
                aria-hidden="true"
                className="size-2.5 rounded-full"
                style={{ backgroundColor: row.color }}
              />
              {row.name}
            </span>
            <span className="font-mono text-sm tabular-nums">
              {formatMoney(row.value, currency, locale)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

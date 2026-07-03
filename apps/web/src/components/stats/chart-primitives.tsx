"use client";

import type { ReactNode } from "react";

/**
 * Shared chart chrome: the token-backed palette and a themed tooltip. Colors are
 * CSS variables (see globals.css `--color-chart-*`), so every chart re-themes
 * with light/dark automatically and never hard-codes a hue. Recharts accepts a
 * CSS-var string anywhere it takes a color.
 */

export const CHART_COLORS = {
  revenue: "var(--color-chart-1)",
  orders: "var(--color-chart-2)",
  grid: "var(--color-chart-grid)",
  axis: "var(--color-muted-foreground)",
  /** Distinct hues for ranked bars (by-service, by-washer), cycled by index. */
  series: [
    "var(--color-chart-1)",
    "var(--color-chart-2)",
    "var(--color-chart-3)",
    "var(--color-chart-4)",
    "var(--color-chart-5)",
  ],
  /** Stable per-tender colors for the payment split. */
  payment: {
    cash: "var(--color-chart-2)",
    card: "var(--color-chart-1)",
    transfer: "var(--color-chart-3)",
    bonus: "var(--color-chart-4)",
  },
} as const;

interface TooltipEntry {
  name?: ReactNode;
  value?: number | string;
  color?: string;
  payload?: Record<string, unknown>;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: ReactNode;
  /** Render the header (e.g. a formatted bucket time) from the raw label. */
  labelFormatter?: (label: ReactNode) => ReactNode;
  /** Format each series value (e.g. money vs. a plain count). */
  formatter?: (value: number, name: string) => ReactNode;
}

/** A themed tooltip surface matching our popover tokens — used by every chart. */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  formatter,
}: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover text-popover-foreground rounded-lg border px-3 py-2 text-xs shadow-md">
      {label != null && (
        <p className="mb-1 font-medium">
          {labelFormatter ? labelFormatter(label) : label}
        </p>
      )}
      <ul className="space-y-0.5">
        {payload.map((entry, index) => {
          const name = String(entry.name ?? "");
          const numeric = Number(entry.value ?? 0);
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: tooltip rows are positional
              key={index}
              className="flex items-center justify-between gap-3"
            >
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ backgroundColor: entry.color }}
                />
                <span className="text-muted-foreground">{name}</span>
              </span>
              <span className="font-mono">
                {formatter ? formatter(numeric, name) : numeric}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

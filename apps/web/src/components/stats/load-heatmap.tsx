"use client";

import type { components } from "@carswash/shared";
import { useTranslations } from "next-intl";

type LoadCell = components["schemas"]["LoadCell"];

// Display Monday→Sunday; the API uses Postgres DOW (0=Sunday … 6=Saturday).
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * A weekday × hour load matrix. Cell intensity scales with the completed-order
 * count (accent hue mixed toward transparent), so busy windows read at a glance.
 * The grid scrolls horizontally on narrow screens; each cell carries an
 * accessible title with its exact figure.
 */
export function LoadHeatmap({ load }: { load: LoadCell[] }) {
  const t = useTranslations("stats");
  const counts = new Map<string, number>();
  for (const cell of load) counts.set(`${cell.dow}:${cell.hour}`, cell.orders);
  const max = Math.max(1, ...load.map((c) => c.orders));

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[560px]">
        <div className="grid grid-cols-[2.5rem_repeat(24,1fr)] gap-1">
          <div />
          {HOURS.map((h) => (
            <div
              key={h}
              className="text-muted-foreground text-center font-mono text-[10px] tabular-nums"
            >
              {h % 3 === 0 ? h : ""}
            </div>
          ))}
          {WEEKDAY_ORDER.map((dow) => (
            <HeatRow
              key={dow}
              label={t(`weekdaysShort.${dow}`)}
              dow={dow}
              counts={counts}
              max={max}
              ordersLabel={t("charts.orders")}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function HeatRow({
  label,
  dow,
  counts,
  max,
  ordersLabel,
}: {
  label: string;
  dow: number;
  counts: Map<string, number>;
  max: number;
  ordersLabel: string;
}) {
  return (
    <>
      <div className="text-muted-foreground flex items-center text-xs">
        {label}
      </div>
      {HOURS.map((hour) => {
        const orders = counts.get(`${dow}:${hour}`) ?? 0;
        const pct = orders === 0 ? 0 : 12 + Math.round((orders / max) * 88);
        return (
          <div
            key={hour}
            title={`${label} ${hour}:00 — ${orders} ${ordersLabel}`}
            className="aspect-square rounded-[3px] border"
            style={{
              backgroundColor:
                pct === 0
                  ? "var(--color-muted)"
                  : `color-mix(in oklch, var(--color-chart-1) ${pct}%, transparent)`,
            }}
          />
        );
      })}
    </>
  );
}

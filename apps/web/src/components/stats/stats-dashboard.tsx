"use client";

import { useState } from "react";
import { DateRangePicker } from "@/components/stats/date-range-picker";
import { StatsEmpty } from "@/components/stats/stats-states";
import { WashStats } from "@/components/stats/wash-stats";
import { type DateRange, ymdInTimeZone } from "@/lib/stats";
import { useTenant } from "@/lib/tenant-context";

/**
 * The statistics dashboard shell: the date-range control and the single-car-wash
 * view. The "today" anchor and all money/time formatting use the **active car
 * wash's** timezone and currency; switching wash (via the header switcher)
 * re-scopes everything through the tenant context.
 */
export function StatsDashboard() {
  const { activeCarWash } = useTenant();

  const timeZone = activeCarWash?.timezone ?? "UTC";
  const today = ymdInTimeZone(new Date(), timeZone);
  const [range, setRange] = useState<DateRange>(() => ({
    from: today,
    to: today,
  }));

  return (
    <div className="space-y-5">
      <DateRangePicker range={range} today={today} onChange={setRange} />

      {activeCarWash ? (
        <WashStats
          carWashId={activeCarWash.id}
          currency={activeCarWash.currency}
          range={range}
        />
      ) : (
        <StatsEmpty />
      )}
    </div>
  );
}

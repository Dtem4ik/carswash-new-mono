"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { DateRangePicker } from "@/components/stats/date-range-picker";
import { NetworkView } from "@/components/stats/network-view";
import { StatsEmpty } from "@/components/stats/stats-states";
import { WashStats } from "@/components/stats/wash-stats";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type DateRange, ymdInTimeZone } from "@/lib/stats";
import { useTenant } from "@/lib/tenant-context";

type View = "wash" | "network";

/**
 * The statistics dashboard shell: the date-range control, an optional
 * wash/network toggle (owners & org admins only), and the matching view. The
 * "today" anchor and all money/time formatting use the **active car wash's**
 * timezone and currency; switching wash (via the header switcher) re-scopes
 * everything through the tenant context.
 */
export function StatsDashboard() {
  const t = useTranslations("stats");
  const { activeCarWash, hasCapability } = useTenant();
  const canNetwork = hasCapability("stats.view_org");

  const timeZone = activeCarWash?.timezone ?? "UTC";
  const today = ymdInTimeZone(new Date(), timeZone);
  const [range, setRange] = useState<DateRange>(() => ({
    from: today,
    to: today,
  }));
  const [view, setView] = useState<View>("wash");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <DateRangePicker range={range} today={today} onChange={setRange} />
        {canNetwork && (
          <Tabs
            value={view}
            onValueChange={(value) => setView(value as View)}
            className="shrink-0"
          >
            <TabsList>
              <TabsTrigger value="wash">{t("tabs.wash")}</TabsTrigger>
              <TabsTrigger value="network">{t("tabs.network")}</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>

      {view === "network" && canNetwork ? (
        <NetworkView carWashId={activeCarWash?.id ?? null} range={range} />
      ) : activeCarWash ? (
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

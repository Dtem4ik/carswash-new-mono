"use client";

import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { StatsDashboard } from "@/components/stats/stats-dashboard";
import { Card } from "@/components/ui/card";
import { useTenant } from "@/lib/tenant-context";

/**
 * The statistics screen: a heading and the dashboard, gated on `stats.view`. A
 * washer (no stats access) gets a clear no-access panel instead of the tools —
 * the nav item is already hidden for them; this guards a direct visit.
 */
export function StatsScreen() {
  const t = useTranslations("stats");
  const { hasCapability } = useTenant();

  if (!hasCapability("stats.view")) {
    return (
      <Card className="mx-auto flex max-w-md flex-col items-center gap-3 p-8 text-center">
        <span
          aria-hidden="true"
          className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full"
        >
          <Lock size={20} />
        </span>
        <h1 className="text-lg font-semibold tracking-tight">
          {t("noAccessTitle")}
        </h1>
        <p className="text-muted-foreground text-sm">{t("noAccessHint")}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground text-sm">{t("subtitle")}</p>
      </div>
      <StatsDashboard />
    </div>
  );
}

"use client";

import { useLocale, useTranslations } from "next-intl";
import { StatTile } from "@/components/stats/stat-tile";
import {
  StatsEmpty,
  StatsError,
  StatsSkeleton,
} from "@/components/stats/stats-states";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useOrgSummary } from "@/hooks/use-stats";
import { formatMoney } from "@/lib/format";
import type { DateRange } from "@/lib/stats";

/**
 * The owner/org_admin network rollup: a per-car-wash comparison table (each row in
 * its own currency) and the network totals GROUPED BY currency. Totals are never
 * summed across currencies — one tile per currency makes that explicit.
 */
export function NetworkView({
  carWashId,
  range,
}: {
  carWashId: string | null;
  range: DateRange;
}) {
  const t = useTranslations("stats.network");
  const locale = useLocale();
  const query = useOrgSummary(carWashId, range, true);

  if (query.isPending) return <StatsSkeleton />;
  if (query.isError)
    return <StatsError error={query.error} onRetry={() => query.refetch()} />;

  const data = query.data;
  if (data.washes.length === 0) return <StatsEmpty />;

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>{t("subtitle")}</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-2">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("colWash")}</TableHead>
                  <TableHead className="text-right">
                    {t("colRevenue")}
                  </TableHead>
                  <TableHead className="text-right">{t("colOrders")}</TableHead>
                  <TableHead className="text-right">{t("colCars")}</TableHead>
                  <TableHead className="text-right">{t("colAvg")}</TableHead>
                  <TableHead className="text-right">
                    {t("colCancelled")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.washes.map((w) => (
                  <TableRow key={w.car_wash_id}>
                    <TableCell className="font-medium">{w.name}</TableCell>
                    <TableCell className="text-primary text-right font-mono tabular-nums">
                      {formatMoney(w.revenue_minor, w.currency, locale)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {w.orders.toLocaleString(locale)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {w.cars_washed.toLocaleString(locale)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatMoney(w.avg_ticket_minor, w.currency, locale)}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-right font-mono tabular-nums">
                      {w.cancelled.toLocaleString(locale)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <div className="space-y-0.5">
          <h2 className="text-sm font-medium">{t("totals")}</h2>
          <p className="text-muted-foreground text-xs">{t("totalsHint")}</p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.totals.map((total) => (
            <StatTile
              key={total.currency}
              label={total.currency}
              value={formatMoney(total.revenue_minor, total.currency, locale)}
              note={`${total.orders.toLocaleString(locale)} · ${total.cars_washed.toLocaleString(locale)}`}
              accent
            />
          ))}
        </div>
      </div>
    </div>
  );
}

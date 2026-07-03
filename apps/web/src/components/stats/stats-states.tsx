"use client";

import { ChartColumnBig, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { extractErrorCode, resolveErrorMessage } from "@/lib/errors";

/** Skeleton mirroring the dashboard: six tiles + a stack of chart cards. */
export function StatsSkeleton() {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length skeleton
          <Card key={i} className="gap-2 p-5">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-16" />
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-40" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-56 w-full" />
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length skeleton
          <Card key={`c-${i}`}>
            <CardHeader>
              <Skeleton className="h-5 w-32" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-56 w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

/** Inline error with the localized code map + a retry affordance (docs/UI.md). */
export function StatsError({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const tStats = useTranslations("stats");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const message = resolveErrorMessage(tErrors, extractErrorCode(error));
  return (
    <div
      role="alert"
      className="border-destructive/30 bg-destructive/5 text-destructive flex flex-col items-start gap-3 rounded-2xl border p-5 text-sm"
    >
      <div className="flex items-center gap-2 font-medium">
        <TriangleAlert size={18} aria-hidden="true" />
        {tStats("loadError")}
      </div>
      <p>{message}</p>
      <Button variant="outline" size="sm" className="h-9" onClick={onRetry}>
        {tCommon("retry")}
      </Button>
    </div>
  );
}

/** Composed empty state for a range with no data — never a blank hole. */
export function StatsEmpty() {
  const t = useTranslations("stats");
  return (
    <div className="bg-card flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed p-12 text-center shadow-sm">
      <span
        aria-hidden="true"
        className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-2xl"
      >
        <ChartColumnBig size={24} />
      </span>
      <div className="space-y-1">
        <p className="font-medium">{t("empty")}</p>
        <p className="text-muted-foreground mx-auto max-w-sm text-sm">
          {t("emptyHint")}
        </p>
      </div>
    </div>
  );
}

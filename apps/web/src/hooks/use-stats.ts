"use client";

import type { components } from "@carswash/shared";
import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "@/lib/api-client";
import type { DateRange } from "@/lib/stats";

/**
 * Statistics queries for the dashboard. Every query is read-only and keyed by the
 * active car wash + resolved date range, so switching wash or range refetches
 * cleanly. All amounts stay canonical (minor units + the response currency) until
 * formatted at the edge. The API interprets `from`/`to` in the wash timezone.
 */

export type StatsSummary = components["schemas"]["StatsSummary"];
export type CollectionOut = components["schemas"]["CollectionOut"];
export type WasherCollectionOut = components["schemas"]["WasherCollectionOut"];
export type TimeseriesOut = components["schemas"]["TimeseriesOut"];
export type OrgSummary = components["schemas"]["OrgSummary"];

type Bucket = "day" | "hour";
type BreakdownKind = "by-service" | "by-package" | "by-car-type";

const rangeKey = (range: DateRange) => [range.from, range.to];

export function useStatsSummary(carWashId: string | null, range: DateRange) {
  const client = useApiClient(carWashId);
  return useQuery({
    queryKey: ["stats", "summary", carWashId, ...rangeKey(range)],
    enabled: carWashId != null,
    queryFn: async (): Promise<StatsSummary> => {
      const { data, error } = await client.GET("/stats/summary", {
        params: { query: { from: range.from, to: range.to } },
      });
      if (error) throw error;
      return data;
    },
  });
}

export function useStatsBreakdown(
  carWashId: string | null,
  range: DateRange,
  kind: BreakdownKind,
) {
  const client = useApiClient(carWashId);
  const path = `/stats/${kind}` as const;
  return useQuery({
    queryKey: ["stats", kind, carWashId, ...rangeKey(range)],
    enabled: carWashId != null,
    queryFn: async (): Promise<CollectionOut> => {
      const { data, error } = await client.GET(path, {
        params: { query: { from: range.from, to: range.to } },
      });
      if (error) throw error;
      return data;
    },
  });
}

export function useStatsByWasher(carWashId: string | null, range: DateRange) {
  const client = useApiClient(carWashId);
  return useQuery({
    queryKey: ["stats", "by-washer", carWashId, ...rangeKey(range)],
    enabled: carWashId != null,
    queryFn: async (): Promise<WasherCollectionOut> => {
      const { data, error } = await client.GET("/stats/by-washer", {
        params: { query: { from: range.from, to: range.to } },
      });
      if (error) throw error;
      return data;
    },
  });
}

export function useStatsTimeseries(
  carWashId: string | null,
  range: DateRange,
  bucket: Bucket,
) {
  const client = useApiClient(carWashId);
  return useQuery({
    queryKey: ["stats", "timeseries", bucket, carWashId, ...rangeKey(range)],
    enabled: carWashId != null,
    queryFn: async (): Promise<TimeseriesOut> => {
      const { data, error } = await client.GET("/stats/timeseries", {
        params: { query: { bucket, from: range.from, to: range.to } },
      });
      if (error) throw error;
      return data;
    },
  });
}

export function useOrgSummary(
  carWashId: string | null,
  range: DateRange,
  enabled: boolean,
) {
  // org-summary ignores the active wash, but the client still keys off it so the
  // query re-runs when the operator switches context; gate on the capability.
  const client = useApiClient(carWashId);
  return useQuery({
    queryKey: ["stats", "org-summary", ...rangeKey(range)],
    enabled,
    queryFn: async (): Promise<OrgSummary> => {
      const { data, error } = await client.GET("/stats/org-summary", {
        params: { query: { from: range.from, to: range.to } },
      });
      if (error) throw error;
      return data;
    },
  });
}

import type { components } from "@carswash/shared";

/**
 * Pure helpers for the statistics dashboard: date-range presets, duration
 * splitting, and payment-split math. Kept free of React and of `Date.now()` (the
 * "today" anchor is passed in) so they are trivially unit-testable and correct in
 * the car wash's timezone — the caller resolves "today" there via
 * {@link ymdInTimeZone} and hands the `YYYY-MM-DD` string in.
 */

export type StatsSummary = components["schemas"]["StatsSummary"];
export type MethodBreakdown = components["schemas"]["MethodBreakdown"];
export type NamedCount = components["schemas"]["NamedCount"];
export type WasherStat = components["schemas"]["WasherStat"];
export type TimeseriesOut = components["schemas"]["TimeseriesOut"];
export type OrgSummary = components["schemas"]["OrgSummary"];

export type RangePreset =
  | "today"
  | "yesterday"
  | "last7"
  | "last30"
  | "month"
  | "custom";

/** A local (car-wash-timezone) date range as inclusive `YYYY-MM-DD` bounds. */
export interface DateRange {
  from: string;
  to: string;
}

/** The presets shown as quick buttons, in display order (custom is separate). */
export const RANGE_PRESETS: readonly Exclude<RangePreset, "custom">[] = [
  "today",
  "yesterday",
  "last7",
  "last30",
  "month",
] as const;

/** `YYYY-MM-DD` for `date` as seen in `timeZone` (en-CA yields ISO order). */
export function ymdInTimeZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Shift a `YYYY-MM-DD` date by whole days, staying in the civil calendar. */
export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** First day of the month that `ymd` falls in. */
export function startOfMonth(ymd: string): string {
  const [y, m] = ymd.split("-");
  return `${y}-${m}-01`;
}

/** Resolve a preset to a concrete range, anchored on `today` (`YYYY-MM-DD`). */
export function presetRange(preset: RangePreset, today: string): DateRange {
  switch (preset) {
    case "yesterday": {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case "last7":
      return { from: addDays(today, -6), to: today };
    case "last30":
      return { from: addDays(today, -29), to: today };
    case "month":
      return { from: startOfMonth(today), to: today };
    default:
      // "today" and the initial "custom" seed both collapse to a single day.
      return { from: today, to: today };
  }
}

/** Which preset (if any) a concrete range corresponds to, for button state. */
export function matchPreset(range: DateRange, today: string): RangePreset {
  for (const preset of RANGE_PRESETS) {
    const candidate = presetRange(preset, today);
    if (candidate.from === range.from && candidate.to === range.to)
      return preset;
  }
  return "custom";
}

/** Break a duration in seconds into hours / minutes / seconds components. */
export function splitDuration(totalSeconds: number): {
  hours: number;
  minutes: number;
  seconds: number;
} {
  const total = Math.max(0, Math.floor(totalSeconds));
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

/** Total non-cash tender (card + transfer + bonus), in minor units. */
export function cashlessMinor(p: MethodBreakdown): number {
  return p.card_minor + p.transfer_minor + p.bonus_minor;
}

/** A range with no completed orders, no cancellations, and no revenue. */
export function isEmptySummary(s: StatsSummary): boolean {
  return s.orders === 0 && s.cancelled === 0 && s.revenue_minor === 0;
}

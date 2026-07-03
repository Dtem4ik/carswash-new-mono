import { describe, expect, it } from "vitest";
import {
  addDays,
  cashlessMinor,
  type DateRange,
  isEmptySummary,
  matchPreset,
  presetRange,
  splitDuration,
  startOfMonth,
  ymdInTimeZone,
} from "./stats";

const TODAY = "2026-06-15"; // a Monday

describe("date arithmetic", () => {
  it("shifts days across month boundaries", () => {
    expect(addDays("2026-06-15", -6)).toBe("2026-06-09");
    expect(addDays("2026-06-01", -1)).toBe("2026-05-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("finds the first day of the month", () => {
    expect(startOfMonth("2026-06-15")).toBe("2026-06-01");
    expect(startOfMonth("2026-01-31")).toBe("2026-01-01");
  });
});

describe("presetRange", () => {
  it("collapses today and yesterday to a single day", () => {
    expect(presetRange("today", TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(presetRange("yesterday", TODAY)).toEqual({
      from: "2026-06-14",
      to: "2026-06-14",
    });
  });

  it("spans the trailing 7 and 30 days inclusive of today", () => {
    expect(presetRange("last7", TODAY)).toEqual({
      from: "2026-06-09",
      to: TODAY,
    });
    expect(presetRange("last30", TODAY)).toEqual({
      from: "2026-05-17",
      to: TODAY,
    });
  });

  it("runs the month from its first day to today", () => {
    expect(presetRange("month", TODAY)).toEqual({
      from: "2026-06-01",
      to: TODAY,
    });
  });
});

describe("matchPreset", () => {
  it("round-trips every preset back to its key", () => {
    for (const preset of [
      "today",
      "yesterday",
      "last7",
      "last30",
      "month",
    ] as const) {
      expect(matchPreset(presetRange(preset, TODAY), TODAY)).toBe(preset);
    }
  });

  it("labels an arbitrary range as custom", () => {
    const range: DateRange = { from: "2026-06-02", to: "2026-06-11" };
    expect(matchPreset(range, TODAY)).toBe("custom");
  });
});

describe("ymdInTimeZone", () => {
  it("resolves the local calendar date, not UTC", () => {
    // 20:00 UTC is next-day 01:00 in Almaty (UTC+5) but same-day 16:00 in NY.
    const instant = new Date("2026-06-15T20:00:00Z");
    expect(ymdInTimeZone(instant, "Asia/Almaty")).toBe("2026-06-16");
    expect(ymdInTimeZone(instant, "America/New_York")).toBe("2026-06-15");
  });
});

describe("splitDuration", () => {
  it("breaks seconds into h/m/s and floors negatives to zero", () => {
    expect(splitDuration(2800)).toEqual({ hours: 0, minutes: 46, seconds: 40 });
    expect(splitDuration(3661)).toEqual({ hours: 1, minutes: 1, seconds: 1 });
    expect(splitDuration(-5)).toEqual({ hours: 0, minutes: 0, seconds: 0 });
  });
});

describe("payment + emptiness helpers", () => {
  it("sums non-cash tenders", () => {
    expect(
      cashlessMinor({
        cash_minor: 100,
        card_minor: 30,
        transfer_minor: 20,
        bonus_minor: 5,
      }),
    ).toBe(55);
  });

  it("flags a summary with no orders, cancellations, or revenue", () => {
    const base = {
      currency: "KZT",
      from: TODAY,
      to: TODAY,
      cars_washed: 0,
      avg_ticket_minor: 0,
      paid_minor: 0,
      unpaid_minor: 0,
      credit_minor: 0,
      payments: {
        cash_minor: 0,
        card_minor: 0,
        transfer_minor: 0,
        bonus_minor: 0,
      },
      avg_duration_seconds: null,
    };
    expect(
      isEmptySummary({ ...base, orders: 0, cancelled: 0, revenue_minor: 0 }),
    ).toBe(true);
    // A range with only a cancellation is not empty — it has something to show.
    expect(
      isEmptySummary({ ...base, orders: 0, cancelled: 2, revenue_minor: 0 }),
    ).toBe(false);
  });
});

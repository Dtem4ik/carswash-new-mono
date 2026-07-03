"use client";

import { CalendarRange } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type DateRange,
  matchPreset,
  presetRange,
  RANGE_PRESETS,
} from "@/lib/stats";

/**
 * Range control: quick presets (today / yesterday / 7 / 30 / month) plus a custom
 * range built from two native date inputs. The active preset is derived from the
 * value (not stored), so it stays correct as "today" advances. `today` is the
 * current date in the **car wash timezone**, resolved by the parent.
 */
export function DateRangePicker({
  range,
  today,
  onChange,
}: {
  range: DateRange;
  today: string;
  onChange: (range: DateRange) => void;
}) {
  const t = useTranslations("stats.range");
  const active = matchPreset(range, today);
  const [customOpen, setCustomOpen] = useState(active === "custom");
  const [draft, setDraft] = useState<DateRange>(range);

  // Keep the custom draft in sync when the range changes from a preset click.
  useEffect(() => setDraft(range), [range]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {RANGE_PRESETS.map((preset) => (
          <Button
            key={preset}
            type="button"
            size="sm"
            variant={active === preset ? "default" : "outline"}
            onClick={() => {
              setCustomOpen(false);
              onChange(presetRange(preset, today));
            }}
          >
            {t(preset)}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant={active === "custom" ? "default" : "outline"}
          aria-expanded={customOpen}
          onClick={() => setCustomOpen((open) => !open)}
        >
          <CalendarRange data-icon="inline-start" />
          {t("custom")}
        </Button>
      </div>

      {customOpen && (
        <div className="bg-card flex flex-wrap items-end gap-3 rounded-lg border p-3 shadow-sm">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="stats-from" className="text-xs">
              {t("from")}
            </Label>
            <Input
              id="stats-from"
              type="date"
              className="w-40 font-mono"
              value={draft.from}
              max={draft.to}
              onChange={(e) =>
                setDraft((d) => ({ ...d, from: e.target.value || d.from }))
              }
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="stats-to" className="text-xs">
              {t("to")}
            </Label>
            <Input
              id="stats-to"
              type="date"
              className="w-40 font-mono"
              value={draft.to}
              min={draft.from}
              onChange={(e) =>
                setDraft((d) => ({ ...d, to: e.target.value || d.to }))
              }
            />
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => onChange({ from: draft.from, to: draft.to })}
          >
            {t("apply")}
          </Button>
        </div>
      )}
    </div>
  );
}

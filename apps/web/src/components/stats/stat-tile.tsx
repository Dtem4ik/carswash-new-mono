import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * A single headline figure. The value renders in Geist Mono with tabular figures
 * (docs/UI.md); the focal tile (revenue) carries the accent color. Supporting
 * notes sit muted below. Pure presentational — all values arrive pre-formatted.
 */
export function StatTile({
  label,
  value,
  note,
  accent = false,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  accent?: boolean;
}) {
  return (
    <Card className="gap-2 p-5">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p
        className={cn(
          "font-mono text-2xl font-semibold tracking-tight tabular-nums",
          accent && "text-primary",
        )}
      >
        {value}
      </p>
      {note != null && <p className="text-muted-foreground text-xs">{note}</p>}
    </Card>
  );
}

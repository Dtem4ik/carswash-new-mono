import type { ReactNode } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/**
 * The framed surface every chart lives in: a titled card with a fixed-height plot
 * area so the grid stays stable across ranges. When a chart has nothing to draw,
 * it passes `isEmpty` and a composed, intentional empty note fills the plot area
 * instead of a blank hole (docs/UI.md).
 */
export function ChartCard({
  title,
  description,
  isEmpty = false,
  emptyLabel,
  children,
}: {
  title: string;
  description?: string;
  isEmpty?: boolean;
  emptyLabel: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        {isEmpty ? (
          <div className="text-muted-foreground flex h-56 items-center justify-center rounded-lg border border-dashed text-sm">
            {emptyLabel}
          </div>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}

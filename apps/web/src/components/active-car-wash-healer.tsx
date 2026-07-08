"use client";

import { useEffect } from "react";
import { clearActiveCarWash, setActiveCarWash } from "@/lib/actions";

/**
 * Persist a healed active-car-wash selection.
 *
 * The (app) layout resolves the tenant context on the server and, when it had to
 * drop a stale/foreign `cw_active` cookie to succeed, renders this component with
 * the wash the API actually resolved (or `null` to clear). Cookies can't be
 * written during a Server Component render, so we call the server action once on
 * mount — the next render then reads the healed cookie and this component is no
 * longer rendered.
 */
export function ActiveCarWashHealer({
  carWashId,
}: {
  carWashId: string | null;
}) {
  useEffect(() => {
    if (carWashId) {
      void setActiveCarWash(carWashId);
    } else {
      void clearActiveCarWash();
    }
  }, [carWashId]);

  return null;
}

import { createApiClient } from "@carswash/shared";
import { apiUrl } from "@/lib/env";
import type { FetchMeOutcome } from "@/lib/me-context";

/** Cookie that holds the operator's chosen active car wash id. */
export const ACTIVE_CAR_WASH_COOKIE = "cw_active";

/**
 * Fetch the resolved tenant context from the API using the generated, fully
 * typed client. The outcome is classified so the caller can distinguish an API
 * outage (`network`) from the API rejecting our chosen car wash (`forbidden`,
 * e.g. a stale/foreign `X-Car-Wash-Id`) — the two need different handling.
 */
export async function fetchMe(
  accessToken: string,
  activeCarWashId?: string,
): Promise<FetchMeOutcome> {
  const client = createApiClient(apiUrl());
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (activeCarWashId) headers["X-Car-Wash-Id"] = activeCarWashId;

  try {
    const { data, error } = await client.GET("/me", { headers });
    if (data && !error) return { ok: true, data };
    // The API answered with an error status (403 tenant, 401, 5xx, …). This is
    // not an outage — surface it as `forbidden` so we retry/heal, never as "is
    // the API running?".
    return { ok: false, kind: "forbidden" };
  } catch {
    // fetch itself threw: the API is unreachable.
    return { ok: false, kind: "network" };
  }
}

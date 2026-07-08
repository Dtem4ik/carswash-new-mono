import type { MeResponse } from "@carswash/shared";

/**
 * Outcome of a single `/me` fetch, classified so the caller can tell a genuine
 * API outage (network) from the API answering with a tenant rejection
 * (forbidden — e.g. a stale `X-Car-Wash-Id` the user can't access).
 */
export type FetchMeOutcome =
  | { ok: true; data: MeResponse }
  | { ok: false; kind: "forbidden" | "network" };

/** A `/me` fetcher parameterised by the active car wash header (omitted = default). */
export type FetchMe = (activeCarWashId?: string) => Promise<FetchMeOutcome>;

/**
 * What to do with the persisted `cw_active` cookie after resolution:
 * - `none`  — leave it as-is (the happy path)
 * - `set`   — overwrite it with the wash the API actually resolved (self-heal)
 * - `clear` — drop it (the API resolved no active wash)
 */
export type CookieHeal =
  | { action: "none" }
  | { action: "set"; carWashId: string }
  | { action: "clear" };

export type MeContextResolution =
  | { status: "ok"; me: MeResponse; heal: CookieHeal }
  | { status: "error"; kind: "forbidden" | "network" };

/**
 * Resolve the tenant context, healing a stale/foreign active-car-wash cookie.
 *
 * A cookie left over from another account (same browser) can point at a car
 * wash the current user can't access; the API then answers `/me` with 403
 * `tenant.car_wash_forbidden`. Rather than surfacing an error, we retry once
 * WITHOUT the header — the API resolves the user's own default wash — and signal
 * that the cookie should be overwritten so the problem heals permanently.
 *
 * A network-level failure is never "healed": there is nothing to retry against a
 * down API, and the caller must show the "is the API running?" message, not the
 * tenant one.
 */
export async function resolveMeContext(
  activeCarWashId: string | undefined,
  fetchMe: FetchMe,
): Promise<MeContextResolution> {
  const first = await fetchMe(activeCarWashId);
  if (first.ok)
    return { status: "ok", me: first.data, heal: { action: "none" } };

  // The API is unreachable, or there was no cookie to blame — nothing to heal.
  if (first.kind === "network" || !activeCarWashId) {
    return { status: "error", kind: first.kind };
  }

  // Stale/foreign cookie: retry letting the API pick the user's default wash.
  const second = await fetchMe(undefined);
  if (!second.ok) return { status: "error", kind: second.kind };

  const resolved = second.data.active_car_wash_id;
  const heal: CookieHeal =
    resolved === null
      ? { action: "clear" }
      : resolved === activeCarWashId
        ? { action: "none" }
        : { action: "set", carWashId: resolved };
  return { status: "ok", me: second.data, heal };
}

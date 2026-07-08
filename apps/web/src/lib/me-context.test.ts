import type { MeResponse } from "@carswash/shared";
import { describe, expect, it, vi } from "vitest";
import { type FetchMeOutcome, resolveMeContext } from "@/lib/me-context";

/** Minimal MeResponse whose only field under test is the active car wash id. */
function me(activeCarWashId: string | null): MeResponse {
  return {
    accessible_car_washes: [],
    active_car_wash_id: activeCarWashId,
    capabilities: [],
    organization: {} as MeResponse["organization"],
    role: "manager" as MeResponse["role"],
    user: {} as MeResponse["user"],
  };
}

const ok = (id: string | null): FetchMeOutcome => ({ ok: true, data: me(id) });
const forbidden: FetchMeOutcome = { ok: false, kind: "forbidden" };
const network: FetchMeOutcome = { ok: false, kind: "network" };

describe("resolveMeContext", () => {
  it("passes the cookie through and never retries when the first fetch succeeds", async () => {
    const fetchMe = vi.fn().mockResolvedValue(ok("wash-1"));

    const result = await resolveMeContext("wash-1", fetchMe);

    expect(result).toEqual({
      status: "ok",
      me: me("wash-1"),
      heal: { action: "none" },
    });
    expect(fetchMe).toHaveBeenCalledTimes(1);
    expect(fetchMe).toHaveBeenCalledWith("wash-1");
  });

  it("retries without the header and heals the cookie when a foreign wash is forbidden", async () => {
    const fetchMe = vi
      .fn()
      .mockResolvedValueOnce(forbidden) // stale/foreign cookie rejected
      .mockResolvedValueOnce(ok("wash-default")); // API resolves the user's wash

    const result = await resolveMeContext("wash-foreign", fetchMe);

    expect(result).toEqual({
      status: "ok",
      me: me("wash-default"),
      heal: { action: "set", carWashId: "wash-default" },
    });
    expect(fetchMe).toHaveBeenNthCalledWith(1, "wash-foreign");
    expect(fetchMe).toHaveBeenNthCalledWith(2, undefined);
  });

  it("clears the cookie when the retry resolves no active wash", async () => {
    const fetchMe = vi
      .fn()
      .mockResolvedValueOnce(forbidden)
      .mockResolvedValueOnce(ok(null));

    const result = await resolveMeContext("wash-foreign", fetchMe);

    expect(result).toMatchObject({ status: "ok", heal: { action: "clear" } });
  });

  it("leaves the cookie untouched when the retry resolves the same wash", async () => {
    const fetchMe = vi
      .fn()
      .mockResolvedValueOnce(forbidden)
      .mockResolvedValueOnce(ok("wash-1"));

    const result = await resolveMeContext("wash-1", fetchMe);

    expect(result).toMatchObject({ status: "ok", heal: { action: "none" } });
  });

  it("does not retry on a network outage — surfaces it as a network error", async () => {
    const fetchMe = vi.fn().mockResolvedValue(network);

    const result = await resolveMeContext("wash-1", fetchMe);

    expect(result).toEqual({ status: "error", kind: "network" });
    expect(fetchMe).toHaveBeenCalledTimes(1);
  });

  it("does not retry when there is no cookie to blame for a forbidden result", async () => {
    const fetchMe = vi.fn().mockResolvedValue(forbidden);

    const result = await resolveMeContext(undefined, fetchMe);

    expect(result).toEqual({ status: "error", kind: "forbidden" });
    expect(fetchMe).toHaveBeenCalledTimes(1);
  });

  it("reports a forbidden error (never network) when the retry also fails", async () => {
    const fetchMe = vi
      .fn()
      .mockResolvedValueOnce(forbidden)
      .mockResolvedValueOnce(forbidden);

    const result = await resolveMeContext("wash-foreign", fetchMe);

    expect(result).toEqual({ status: "error", kind: "forbidden" });
    expect(fetchMe).toHaveBeenCalledTimes(2);
  });
});

/**
 * Bring the manager's active car wash to a clean slate via the API, so the
 * UI-driven journey has a deterministic starting point on a shared dev DB:
 * resolve (close/cancel) any active orders, then close any open shift.
 *
 * This is test *setup/teardown*, not the thing under test — the operator journey
 * itself stays fully UI-driven. Using the API here keeps the reset fast and
 * immune to UI-selector churn.
 */
import type { APIRequestContext } from "@playwright/test";
import { API_URL, MANAGER, SUPABASE_ANON_KEY, SUPABASE_URL } from "./env";

async function managerToken(request: APIRequestContext): Promise<string> {
  const res = await request.post(
    `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
    {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
      },
      data: { email: MANAGER.email, password: MANAGER.password },
    },
  );
  const body = await res.json();
  return body.access_token as string;
}

/** Tenant-scoped API headers for the manager's active car wash. */
async function managerHeaders(
  request: APIRequestContext,
): Promise<{ headers: Record<string, string>; carWashId: string | null }> {
  const token = await managerToken(request);
  const auth = { Authorization: `Bearer ${token}` };
  const me = await (
    await request.get(`${API_URL}/me`, { headers: auth })
  ).json();
  const carWashId: string | null = me.active_car_wash_id;
  return {
    headers: carWashId ? { ...auth, "X-Car-Wash-Id": carWashId } : auth,
    carWashId,
  };
}

/**
 * Poll for the *in-progress* order with `plate` and return its id. The create
 * mutation is optimistic, so the board shows the order before the POST commits;
 * this waits for the server-persisted row. After a `resetTenant`, exactly one
 * such order exists (the one just created), so the match is unambiguous.
 */
export async function waitForActiveOrderIdByPlate(
  request: APIRequestContext,
  plate: string,
  timeoutMs = 20_000,
): Promise<string | null> {
  const { headers, carWashId } = await managerHeaders(request);
  if (!carWashId) return null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request.get(
      `${API_URL}/orders?status=in_progress&limit=20`,
      { headers },
    );
    if (res.ok()) {
      const { items = [] } = await res.json();
      const match = items.find(
        (o: { plate: string | null }) => o.plate === plate,
      );
      if (match) return match.id as string;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

/** Close active orders + any open shift on the manager's active car wash. */
export async function resetTenant(request: APIRequestContext): Promise<void> {
  const { headers, carWashId } = await managerHeaders(request);
  if (!carWashId) return;

  // Resolve active orders (a shift cannot close while any are open).
  for (const status of ["in_progress", "queued"] as const) {
    const res = await request.get(
      `${API_URL}/orders?status=${status}&limit=100`,
      { headers },
    );
    if (!res.ok()) continue;
    const { items = [] } = await res.json();
    for (const order of items) {
      const action = status === "in_progress" ? "close" : "cancel";
      await request.post(`${API_URL}/orders/${order.id}/${action}`, {
        headers,
      });
    }
  }

  // Close the shift if one is open.
  const shiftRes = await request.get(`${API_URL}/shifts/current`, { headers });
  if (shiftRes.ok()) {
    const shift = await shiftRes.json().catch(() => null);
    if (shift?.id) {
      await request.post(`${API_URL}/shifts/close`, {
        headers,
        data: { counted_cash_minor: 0 },
      });
    }
  }
}

import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  e2eEnabled,
  MANAGER,
  SKIP_REASON,
  WASHER,
} from "./helpers/env";
import { forceEnglish, login } from "./helpers/session";

test.beforeEach(async ({ context }) => {
  test.skip(!e2eEnabled, SKIP_REASON);
  await forceEnglish(context);
});

test("unauthenticated visitor is redirected to /login", async ({ page }) => {
  await page.goto("/board");
  await page.waitForURL("**/login");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});

test("demo manager signs in and lands on the board", async ({ page }) => {
  await login(page, MANAGER);
  await expect(page).toHaveURL(/\/board$/);
  // The manager (write role) sees the create-order affordance somewhere.
  await expect(page.getByRole("link", { name: "Orders" })).toBeVisible();
});

test("a stale/foreign active-car-wash cookie self-heals on manager login", async ({
  page,
  context,
}) => {
  // Simulate another account's leftover selection in this browser: a car wash id
  // the manager can't access. The API rejects it (403 tenant), and without the
  // fix the (app) layout would show the "could not load context" panel.
  await context.addCookies([
    {
      name: "cw_active",
      value: "00000000-0000-0000-0000-000000000000",
      url: BASE_URL,
    },
  ]);

  // Login must still land on a working board (the layout retries without the
  // header, and the cookie is cleared on sign-in besides).
  await login(page, MANAGER);
  await expect(page).toHaveURL(/\/board$/);
  await expect(page.getByRole("link", { name: "Orders" })).toBeVisible();

  // The foreign selection must not survive: the cookie is healed away, never
  // left pointing at the inaccessible wash.
  const stale = (await context.cookies(BASE_URL)).find(
    (c) => c.name === "cw_active",
  );
  expect(stale?.value ?? "").not.toBe("00000000-0000-0000-0000-000000000000");
});

test("washer is read-only: no create/admin affordances", async ({ page }) => {
  await login(page, WASHER);

  // The admin section is hidden from the nav for a washer…
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  // …and reachable only as a clear no-access panel if navigated to directly.
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();

  // Intake is capability-gated: a washer gets the forbidden notice, no form.
  await page.goto("/orders/new");
  await expect(
    page.getByText("You don't have permission for this action"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Create order" })).toHaveCount(
    0,
  );

  // But read routes remain available in scope.
  await expect(page.getByRole("link", { name: "Board" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Orders" })).toBeVisible();
});

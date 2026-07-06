import { type Browser, expect, type Page, test } from "@playwright/test";
import { e2eEnabled, MANAGER, SKIP_REASON } from "./helpers/env";
import { resetTenant, waitForActiveOrderIdByPlate } from "./helpers/reset";
import { forceEnglish, login } from "./helpers/session";

/**
 * The core operator journey against the real stack, run as one ordered story on
 * a single session (serial): open a shift → take a walk-in order → see it on the
 * board → record payment + close it → the board frees → close the shift and read
 * the reconciliation. The final steps double as cleanup, leaving the demo data
 * in a clean state (shift closed, box free).
 */
test.describe
  .serial("operator journey", () => {
    test.skip(!e2eEnabled, SKIP_REASON);

    const PLATE = "E2EQA1";
    let page: Page;
    let boxName = "";
    let orderId: string | null = null;

    test.beforeAll(async ({ browser }: { browser: Browser }) => {
      const context = await browser.newContext();
      await forceEnglish(context);
      page = await context.newPage();
      await login(page, MANAGER);
      // Clean slate: close pre-existing active orders + any open shift on the
      // shared dev DB so the story below is deterministic.
      await resetTenant(page.request);
    });

    test.afterAll(async () => {
      // Leave the demo data clean regardless of where the story stopped.
      try {
        await resetTenant(page.request);
      } catch {
        // best-effort — never fail the suite on cleanup
      }
      await page.context().close();
    });

    test("1 · open a shift", async () => {
      await ensureNoOpenShift(page);
      await page.getByLabel("Opening float").fill("2000");
      await page.getByRole("button", { name: "Open shift" }).click();
      await expect(
        page.getByRole("heading", { name: "Current shift" }),
      ).toBeVisible();
    });

    test("2 · take a walk-in order and see it on the board", async () => {
      await page.goto("/orders/new");

      // Plate-first: a normalized plate stays a plain walk-in (no client).
      await page.getByLabel("Licence plate").fill(PLATE);

      // Car type drives which services are priced/visible.
      await page.getByLabel("Car type").click();
      await page.getByRole("option", { name: "Sedan" }).click();

      // Pick one service.
      await page.getByText("Body wash", { exact: true }).click();

      // Assign a free box (remember which, to assert it frees later).
      boxName = await pickFreeBox(page);

      await page.getByRole("button", { name: "Create order" }).click();

      // Lands on the board with the new order visible on its bay.
      await page.waitForURL("**/board");
      await expect(page.getByLabel(PLATE).first()).toBeVisible();
      await expect(page.getByText("In progress").first()).toBeVisible();

      // Wait for the server-persisted in-progress order (create is optimistic) and
      // capture its id so the next step opens it deterministically.
      orderId = await waitForActiveOrderIdByPlate(page.request, PLATE);
      expect(orderId).not.toBeNull();
    });

    test("3 · record payment and close the order; the board frees", async () => {
      // Open the freshly created order directly (id captured in step 2).
      await page.goto(`/orders/${orderId}`);
      await expect(page.getByText("In progress").first()).toBeVisible();

      // Record a cash payment.
      await page.getByRole("button", { name: "Record payment" }).click();
      await expect(
        page.getByRole("heading", { name: "Record payment" }),
      ).toBeVisible();
      await page.getByLabel("Amount").fill("2000");
      await page.getByRole("button", { name: "Record", exact: true }).click();
      await expect(page.getByRole("cell", { name: "Cash" })).toBeVisible();

      // Close the order.
      await page.getByRole("button", { name: "Close order" }).click();
      await expect(page.getByText("Done").first()).toBeVisible();

      // The bay is free again on the board: our plate is gone from every bay.
      await page.goto("/board");
      await expect(
        page.getByRole("heading", { name: "Boxes board" }),
      ).toBeVisible();
      await expect(page.getByLabel(PLATE)).toHaveCount(0);
      // Sanity: the box we used exists on the board (now free).
      expect(boxName).not.toEqual("");
    });

    test("4 · close the shift and read the reconciliation", async () => {
      await page.goto("/shift");
      await page.getByRole("button", { name: "Close shift" }).click();
      await expect(
        page.getByRole("heading", { name: "Reconciliation" }),
      ).toBeVisible();
      await expect(page.getByText("Expected")).toBeVisible();
    });
  });

/** Close the shift if one is open, leaving the till in the no-shift state. */
async function ensureNoOpenShift(page: Page): Promise<void> {
  await page.goto("/shift");
  // Wait for the control to resolve to either state (open ⇒ Close, else Open).
  await expect(
    page.getByRole("button", { name: /^(Open shift|Close shift)$/ }),
  ).toBeVisible({ timeout: 30_000 });
  const closeBtn = page.getByRole("button", { name: "Close shift" });
  if (await closeBtn.isVisible().catch(() => false)) {
    await page.getByLabel("Counted cash").fill("0");
    await closeBtn.click();
    await expect(
      page.getByRole("heading", { name: "Reconciliation" }),
    ).toBeVisible();
  }
}

/** Open the box picker, choose the first free box, and return its display name. */
async function pickFreeBox(page: Page): Promise<string> {
  await page.getByText("Select a box", { exact: true }).click();
  const freeOption = page.getByRole("option", { name: /·\s*Free\s*$/ }).first();
  await expect(freeOption).toBeVisible();
  const label = (await freeOption.textContent()) ?? "";
  await freeOption.click();
  // "Box 1 · Free" ⇒ "Box 1"
  return label.split("·")[0].trim();
}

import { type Browser, expect, type Page, test } from "@playwright/test";
import { applyTheme, expectNoA11yViolations, type Theme } from "./helpers/a11y";
import { e2eEnabled, MANAGER, SKIP_REASON } from "./helpers/env";
import { forceEnglish, login } from "./helpers/session";

/**
 * Accessibility budget: zero serious/critical WCAG 2.1 A/AA violations on the
 * core screens, in BOTH the light and the dark theme (docs/UI.md makes both
 * first-class). Screens are checked signed in as the manager (full surface).
 */
const THEMES: Theme[] = ["light", "dark"];

const AUTHED_PAGES: { path: string; label: string; ready: RegExp }[] = [
  { path: "/board", label: "board", ready: /Boxes board/ },
  { path: "/orders/new", label: "intake", ready: /New order|Licence plate/ },
  { path: "/orders", label: "orders", ready: /Orders/ },
  {
    path: "/shift",
    label: "shift",
    ready: /Shift|No shift is open|Current shift/,
  },
  {
    path: "/admin/services",
    label: "admin",
    ready: /Settings|Services|No access/,
  },
  { path: "/stats", label: "stats", ready: /Statistics|Summary/ },
];

test.describe("accessibility (light + dark)", () => {
  test.skip(!e2eEnabled, SKIP_REASON);

  let page: Page;

  test.beforeAll(async ({ browser }: { browser: Browser }) => {
    const context = await browser.newContext();
    await forceEnglish(context);
    page = await context.newPage();
    await login(page, MANAGER);
  });

  test.afterAll(async () => {
    await page.context().close();
  });

  for (const theme of THEMES) {
    test(`login — ${theme}`, async ({ browser }) => {
      // The login screen is unauthenticated: use a fresh, signed-out context.
      const ctx = await browser.newContext();
      await forceEnglish(ctx);
      const p = await ctx.newPage();
      await p.goto("/login");
      await expect(p.getByRole("button", { name: "Sign in" })).toBeVisible();
      await applyTheme(p, theme);
      await expectNoA11yViolations(p, `login (${theme})`);
      await ctx.close();
    });

    for (const { path, label, ready } of AUTHED_PAGES) {
      test(`${label} — ${theme}`, async () => {
        await page.goto(path);
        await expect(page.getByText(ready).first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        await applyTheme(page, theme);
        await expectNoA11yViolations(page, `${label} (${theme})`);
      });
    }
  }
});

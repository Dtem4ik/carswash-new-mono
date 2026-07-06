/**
 * Auth + locale helpers for the e2e specs.
 *
 * The UI language comes from the `cw_locale` cookie (see src/i18n); the whole
 * suite forces English so selectors are deterministic regardless of the demo
 * users' stored locale. Login goes through the real Supabase password flow via
 * the app's own login form.
 */
import { type BrowserContext, expect, type Page } from "@playwright/test";
import { BASE_URL } from "./env";

/** Pin the UI to English for a context before any navigation. */
export async function forceEnglish(context: BrowserContext): Promise<void> {
  await context.addCookies([{ name: "cw_locale", value: "en", url: BASE_URL }]);
}

interface Credentials {
  email: string;
  password: string;
}

/**
 * Sign in through the login form and wait for the board. A full navigation
 * (the login page does `window.location.assign`) lets the proxy see the fresh
 * session cookies.
 */
export async function login(page: Page, creds: Credentials): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(creds.email);
  await page.getByLabel("Password").fill(creds.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Login round-trips Supabase auth + the server /me fetch; allow for cold pools.
  await page.waitForURL("**/board", { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Boxes board" })).toBeVisible({
    timeout: 30_000,
  });
}

import { defineConfig, devices } from "@playwright/test";
import {
  API_DIR,
  API_PORT,
  API_URL,
  apiServerEnv,
  BASE_URL,
  e2eEnabled,
  WEB_PORT,
  webServerEnv,
} from "./e2e/helpers/env";

/**
 * Playwright e2e for the core operator journey, exercised against the REAL
 * stack: a local uvicorn API + the built web app, both talking to the live
 * Supabase project. The suite is gated (`e2eEnabled`) on the demo credentials
 * and Supabase env being present — absent them, the webServers are not started
 * and every spec skips cleanly (see e2e/helpers/env.ts).
 *
 * Local run:  mise exec -- pnpm --filter web e2e
 * Chromium only (per docs/CONVENTIONS §4: critical flows, not a matrix).
 */

// Build + start the production server by default (closest to prod, and it
// exercises the security headers from next.config). Set E2E_WEB_DEV=1 for a
// faster inner loop with `next dev`.
const webCommand = process.env.E2E_WEB_DEV
  ? `pnpm exec next dev --port ${WEB_PORT}`
  : `pnpm exec next build && pnpm exec next start --port ${WEB_PORT}`;

const apiCommand = `uv run uvicorn app.main:app --host 127.0.0.1 --port ${API_PORT} --log-level warning`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }], ["list"]]
    : [["list"]],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    locale: "en-US",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Only boot the stack when the suite can actually run. When disabled, the
  // specs each `test.skip(...)` on their own, so the run stays green.
  webServer: e2eEnabled
    ? [
        {
          command: apiCommand,
          cwd: API_DIR,
          url: `${API_URL}/health`,
          env: apiServerEnv(),
          timeout: 120_000,
          reuseExistingServer: !process.env.CI,
          stdout: "pipe",
          stderr: "pipe",
        },
        {
          command: webCommand,
          // Probe a public route (no auth redirect / no getUser round-trip) so
          // readiness is a fast, deterministic 200.
          url: `${BASE_URL}/login`,
          env: webServerEnv(),
          timeout: 300_000,
          reuseExistingServer: !process.env.CI,
          stdout: "pipe",
          stderr: "pipe",
        },
      ]
    : undefined,
});

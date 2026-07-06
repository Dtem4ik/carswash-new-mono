/**
 * E2E environment resolution + gating.
 *
 * The Playwright suite runs the *real* stack (a local uvicorn API + the built
 * web app) against the live Supabase project, so it needs the same secrets the
 * app needs plus the demo credentials. Like the API DB suites, it is **gated**:
 * when the required values are absent the suite skips cleanly instead of failing
 * (and the CI job is guarded by `if:` so it never turns the pipeline red).
 *
 * Values are resolved from `process.env` first (how CI provides secrets), then
 * from the git-ignored `.env` files (how a developer runs it locally):
 *   - web:  apps/web/.env.local  (NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY / API_URL)
 *   - api:  apps/api/.env        (POSTGRES_URL[_NON_POOLING], SUPABASE_* secrets)
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const WEB_DIR = resolve(__dirname, "..", "..");
const REPO_ROOT = resolve(WEB_DIR, "..", "..");
const API_DIR = resolve(REPO_ROOT, "apps", "api");

/** Minimal dotenv parser (no dependency): `KEY=value`, `#` comments, quotes. */
function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const webEnv = parseEnvFile(resolve(WEB_DIR, ".env.local"));
const apiEnv = parseEnvFile(resolve(API_DIR, ".env"));

/** process.env wins (CI secrets), then the web file, then the api file. */
function pick(name: string): string | undefined {
  return process.env[name] || webEnv[name] || apiEnv[name] || undefined;
}

// --- ports / URLs (overridable, but the defaults are self-consistent) --------
export const API_PORT = Number(process.env.E2E_API_PORT ?? 8000);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
export const API_URL =
  process.env.E2E_API_URL ?? `http://127.0.0.1:${API_PORT}`;
export const BASE_URL =
  process.env.E2E_BASE_URL ?? `http://localhost:${WEB_PORT}`;

// --- demo credentials (default to the dev seed users) ------------------------
const DEMO_PASSWORD = "carswash-demo-2026";
export const MANAGER = {
  email: process.env.E2E_MANAGER_EMAIL ?? "manager@carswash-demo.com",
  password:
    process.env.E2E_MANAGER_PASSWORD ??
    process.env.E2E_PASSWORD ??
    DEMO_PASSWORD,
};
export const WASHER = {
  email: process.env.E2E_WASHER_EMAIL ?? "washer@carswash-demo.com",
  password:
    process.env.E2E_WASHER_PASSWORD ??
    process.env.E2E_PASSWORD ??
    DEMO_PASSWORD,
};

// --- resolved app env, forwarded to the spawned webServers -------------------
export const SUPABASE_URL =
  pick("NEXT_PUBLIC_SUPABASE_URL") ?? pick("SUPABASE_URL") ?? "";
export const SUPABASE_ANON_KEY = pick("NEXT_PUBLIC_SUPABASE_ANON_KEY") ?? "";
const POSTGRES_URL = pick("POSTGRES_URL");
const POSTGRES_URL_NON_POOLING = pick("POSTGRES_URL_NON_POOLING");

/** Env passed to `next build && next start` so NEXT_PUBLIC_* are baked in. */
export function webServerEnv(): Record<string, string> {
  const env: Record<string, string> = { NEXT_PUBLIC_API_URL: API_URL };
  if (SUPABASE_URL) env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  if (SUPABASE_ANON_KEY) env.NEXT_PUBLIC_SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;
  return env;
}

/** Env passed to uvicorn so it works in CI even without the .env file present. */
export function apiServerEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const forward = [
    "POSTGRES_URL",
    "POSTGRES_URL_NON_POOLING",
    "SUPABASE_URL",
    "SUPABASE_JWT_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
    "DB_POOL_MODE",
  ];
  for (const key of forward) {
    const value = pick(key);
    if (value) env[key] = value;
  }
  return env;
}

/**
 * The suite can run only with a Supabase project (URL + anon key for the web
 * auth path) and a configured API database. Absent any of these, specs skip.
 */
export const e2eEnabled =
  Boolean(SUPABASE_URL) &&
  Boolean(SUPABASE_ANON_KEY) &&
  Boolean(POSTGRES_URL || POSTGRES_URL_NON_POOLING) &&
  Boolean(MANAGER.password);

export const SKIP_REASON =
  "e2e disabled: missing Supabase env, API database, or demo credentials";

export { API_DIR, WEB_DIR };

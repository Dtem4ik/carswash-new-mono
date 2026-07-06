import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/**
 * Security response headers (Phase 6b hardening).
 *
 * A pragmatic, app-aware CSP ("CSP-lite"): it locks down framing, base URI,
 * form targets, objects, and network egress to the origins the app actually
 * talks to (Supabase auth/realtime + the API), while keeping `script/style`
 * permissive because Next's App Router emits inline bootstrap without a nonce.
 * A nonce-based strict `script-src` is tracked as a deferred item in the Phase
 * 6b security review. The rest are unconditional best-practice headers.
 */
const isProd = process.env.NODE_ENV === "production";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
const supabaseWs = supabaseUrl?.replace(/^http/, "ws");

const connectSrc = ["'self'", supabaseUrl, supabaseWs, apiUrl]
  .filter(Boolean)
  .join(" ");

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  // 'unsafe-eval' is only needed by React Refresh in dev, never in production.
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  `connect-src ${connectSrc}`,
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig: NextConfig = {
  // @carswash/shared ships raw TypeScript (workspace package); transpile it.
  transpilePackages: ["@carswash/shared"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

// Wire next-intl's request config (cookie-based locale, no i18n routing).
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);

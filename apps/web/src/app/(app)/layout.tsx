import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActiveCarWashHealer } from "@/components/active-car-wash-healer";
import { Providers } from "@/components/providers";
import { AppShell } from "@/components/shell/app-shell";
import { ACTIVE_CAR_WASH_COOKIE, fetchMe } from "@/lib/api";
import { type CookieHeal, resolveMeContext } from "@/lib/me-context";
import { createClient } from "@/lib/supabase/server";

// Reads the session + active car wash cookie and calls the API per request.
export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const cookieStore = await cookies();
  const activeCarWash = cookieStore.get(ACTIVE_CAR_WASH_COOKIE)?.value;

  // Resolve the tenant context. A stale/foreign `cw_active` cookie (left over
  // from another account in the same browser) makes the API answer 403; rather
  // than error out, resolveMeContext retries without the header and tells us to
  // heal the cookie so the board still loads.
  const resolution = session
    ? await resolveMeContext(activeCarWash, (id) =>
        fetchMe(session.access_token, id),
      )
    : ({ status: "error", kind: "network" } as const);

  // shadcn persists the sidebar state in the `sidebar_state` cookie; read it
  // here so the server renders the right width and there is no flash on reload.
  const defaultSidebarOpen =
    cookieStore.get("sidebar_state")?.value !== "false";

  if (resolution.status === "error") {
    const t = await getTranslations("shell");
    // Only a genuine outage gets the "is the API running?" copy; a tenant/403
    // case (server answered) must never surface it.
    const message =
      resolution.kind === "network"
        ? t("contextUnavailable")
        : t("contextForbidden");
    return (
      <main className="flex min-h-[100dvh] items-center justify-center p-8">
        <p className="text-destructive max-w-md text-center text-sm">
          {message}
        </p>
      </main>
    );
  }

  const { me, heal } = resolution;

  return (
    <Providers me={me} userEmail={user.email ?? null}>
      {healElement(heal)}
      <AppShell defaultSidebarOpen={defaultSidebarOpen}>{children}</AppShell>
    </Providers>
  );
}

/** Render the client healer only when the cookie actually needs rewriting. */
function healElement(heal: CookieHeal) {
  if (heal.action === "none") return null;
  return (
    <ActiveCarWashHealer
      carWashId={heal.action === "set" ? heal.carWashId : null}
    />
  );
}

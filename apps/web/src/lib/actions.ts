"use server";

import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE } from "@/i18n/config";
import { ACTIVE_CAR_WASH_COOKIE } from "@/lib/api";

const ONE_YEAR = 60 * 60 * 24 * 365;

/** Persist the operator's active car wash; the server reads it on the next render. */
export async function setActiveCarWash(carWashId: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_CAR_WASH_COOKIE, carWashId, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
  });
}

/**
 * Drop the active-car-wash selection. Called on sign-in and sign-out so a user
 * switch in the same browser never inherits another account's chosen wash (which
 * would otherwise 403 against the new user's accessible washes).
 */
export async function clearActiveCarWash(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(ACTIVE_CAR_WASH_COOKIE);
}

/** Persist the operator's UI language; next-intl reads it on the next request. */
export async function setLocale(locale: string): Promise<void> {
  if (!isLocale(locale)) return;
  const cookieStore = await cookies();
  cookieStore.set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: ONE_YEAR,
    sameSite: "lax",
  });
}

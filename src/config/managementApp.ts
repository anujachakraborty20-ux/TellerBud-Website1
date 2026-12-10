/**
 * Public website → TellerBud Management App login bridge.
 *
 * Approved journey: tellerbud.com/login (and Login buttons) open the Management
 * App's main /login portal-selection page (Admin + Business Owner, and any
 * other roles the Management App exposes). Do not force ?portal=business-owner.
 *
 * Configure the real hosted Management App origin via VITE_MANAGEMENT_APP_URL
 * (deployment env). Never ship a placeholder host. When unset/invalid, the
 * /login entry shows an unavailable state instead of redirecting.
 */

/// <reference types="vite/client" />

/** Website path that Login buttons and direct navigation use. */
export const PUBLIC_LOGIN_PATH = "/login";

export function normalizePublicPathname(pathname: string): string {
  return pathname.replace(/\/$/, "") || "/";
}

/** True for `/login` and `/login/` (direct navigation + refresh). */
export function isPublicLoginPath(pathname: string): boolean {
  return normalizePublicPathname(pathname) === PUBLIC_LOGIN_PATH;
}

/**
 * Management App origin from deployment configuration.
 * Example: https://management.tellerbud.com  (no trailing path)
 */
export function getConfiguredManagementAppBaseUrl(): string {
  const raw = import.meta.env.VITE_MANAGEMENT_APP_URL;
  return typeof raw === "string" ? raw.trim() : "";
}

export type ManagementAppLoginResolution =
  | { ok: true; url: string; baseUrl: string }
  | { ok: false; reason: "missing" | "invalid" | "self_redirect" };

/**
 * Validate the configured Management App host and build the main /login URL.
 * Rejects empty values, non-https absolute URLs, and hosts that would loop
 * back to this website's /login entry.
 */
export function resolveManagementAppLoginDestination(
  configuredBaseUrl: string,
  options?: { websiteOrigin?: string },
): ManagementAppLoginResolution {
  const trimmed = configuredBaseUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: "missing" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "invalid" };
  }

  // Production must use https; allow http only for local Management App hosts.
  const isLocalHost =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname.endsWith(".local");
  if (parsed.protocol !== "https:" && !isLocalHost) {
    return { ok: false, reason: "invalid" };
  }

  const websiteOrigin = (options?.websiteOrigin ?? "").replace(/\/$/, "");
  if (websiteOrigin) {
    const managementOrigin = parsed.origin;
    if (managementOrigin === websiteOrigin) {
      return { ok: false, reason: "self_redirect" };
    }
  }

  const baseUrl = parsed.origin;
  return {
    ok: true,
    baseUrl,
    url: `${baseUrl}/login`,
  };
}

/** Convenience: resolve using the build-time env value. */
export function getManagementAppLoginDestination(websiteOrigin?: string): ManagementAppLoginResolution {
  return resolveManagementAppLoginDestination(
    getConfiguredManagementAppBaseUrl(),
    { websiteOrigin },
  );
}

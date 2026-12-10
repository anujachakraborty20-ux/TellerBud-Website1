import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Loader2, LogIn } from "lucide-react";
import {
  getManagementAppLoginDestination,
  type ManagementAppLoginResolution,
} from "../config/managementApp";

/**
 * Public /login entry: redirects to the Management App main /login page
 * (portal selection). Shows a clear unavailable state when
 * VITE_MANAGEMENT_APP_URL is missing or invalid.
 */
export default function LoginEntryPage() {
  const [resolution, setResolution] = useState<ManagementAppLoginResolution | null>(
    null,
  );

  const websiteOrigin = useMemo(() => {
    if (typeof window === "undefined") return undefined;
    return window.location.origin;
  }, []);

  useEffect(() => {
    const next = getManagementAppLoginDestination(websiteOrigin);
    setResolution(next);
    if (next.ok) {
      // Full navigation so refresh on Management App /login is independent of
      // the marketing SPA. replace avoids stacking website /login in history.
      window.location.replace(next.url);
    }
  }, [websiteOrigin]);

  if (!resolution) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-6 py-16">
        <div
          className="flex items-center gap-3 text-[#182026]/80"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="w-5 h-5 animate-spin text-[#008C95]" />
          <span className="text-sm font-medium">Opening TellerBud login…</span>
        </div>
      </div>
    );
  }

  if (resolution.ok === true) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-6 py-16">
        <div
          className="max-w-md w-full text-center space-y-4"
          role="status"
          aria-live="polite"
        >
          <div className="mx-auto w-12 h-12 rounded-full bg-[#DFF4F3] text-[#008C95] flex items-center justify-center">
            <LogIn className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-[#090D10] tracking-tight">
            Redirecting to TellerBud Login
          </h1>
          <p className="text-sm text-[#182026]/75 leading-relaxed">
            You are being taken to the TellerBud Management App login page, where
            you can choose Admin or Business Owner sign-in.
          </p>
          <Loader2 className="w-5 h-5 animate-spin text-[#008C95] mx-auto" />
          <p className="text-xs text-[#182026]/55 break-all">{resolution.url}</p>
          <a
            href={resolution.url}
            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 bg-[#008C95] hover:bg-[#005F67] text-[#FCFCFB] text-sm font-semibold rounded-full transition-colors"
          >
            Continue to login
          </a>
        </div>
      </div>
    );
  }

  const failureReason =
    resolution.ok === false ? resolution.reason : ("missing" as const);
  const unavailableCopy =
    failureReason === "self_redirect"
      ? "The Management App URL is misconfigured and would redirect back to this website. Set VITE_MANAGEMENT_APP_URL to the real hosted Management App origin."
      : failureReason === "invalid"
        ? "The configured Management App URL is invalid. Set VITE_MANAGEMENT_APP_URL to a valid https origin for the Management App."
        : "Business and Admin login is temporarily unavailable because the Management App host is not configured for this deployment (VITE_MANAGEMENT_APP_URL).";

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-6 py-16">
      <div
        className="max-w-lg w-full p-6 sm:p-8 rounded-3xl border border-amber-200 bg-amber-50/80 text-amber-950 space-y-3"
        role="alert"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-2">
            <h1 className="text-lg font-bold tracking-tight">
              Login temporarily unavailable
            </h1>
            <p className="text-sm leading-relaxed font-medium">{unavailableCopy}</p>
            <p className="text-xs text-amber-900/80 leading-relaxed">
              Once the Management App is hosted, configure{" "}
              <code className="font-mono text-[11px]">VITE_MANAGEMENT_APP_URL</code>{" "}
              to that origin (for example{" "}
              <code className="font-mono text-[11px]">
                https://&lt;management-host&gt;
              </code>
              ). Public Login then opens the Management App{" "}
              <code className="font-mono text-[11px]">/login</code> portal
              selection page.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

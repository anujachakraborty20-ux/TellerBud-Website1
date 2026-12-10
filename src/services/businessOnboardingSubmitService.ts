/**
 * Public website → Firebase callable submitBusinessOnboardingApplication.
 *
 * Payload fields match the backend allowlist in tellerbud_backend
 * `functions/src/business_onboarding_website_submit.ts`. Always sends an opaque
 * client `idempotencyKey` ([A-Za-z0-9_-]{8,128}). Never sends the client
 * fingerprint to Firebase and never derives the key from phone/email.
 *
 * ## Browser storage (localStorage)
 * Key: `tb_biz_onboarding_submit_intent_v1`
 *
 * Persists across page refresh so an ambiguous network result does not mint a
 * new create. Stored fields only:
 * - `idempotencyKey` (opaque)
 * - `fingerprintHash` (SHA-256 of validated payload; not the raw form)
 * - `state`: `uncertain` | `confirmed`
 * - `intentStartedAtMs` (client clock for the 24h idempotency window)
 * - `receipt` when confirmed: `{ applicationId, status, submittedAt, created }`
 *
 * Does **not** store names, phone, email, addresses, or message. Cleared when
 * starting a new acknowledged intent after expiry or after the applicant
 * acknowledges a prior uncertain attempt with changed details.
 *
 * Server honors the same key for identical details for 24 hours
 * (`created: false` on replay). After that window the same key may create a
 * new application — the client starts a fresh key after local TTL expiry.
 */

import { FirebaseError } from "firebase/app";
import { httpsCallable, type Functions } from "firebase/functions";

/** Exact website field names accepted by the callable allowlist (+ idempotencyKey). */
export interface BusinessOnboardingSubmitPayload {
  fullName: string;
  businessName: string;
  phone: string;
  numberOfAgents: number;
  operatingCities: string[];
  locations: Array<{ city: string; address: string }>;
  providers: string[];
  /** Required Owner sign-in email → stored as websiteData.email (Step 23V). */
  email: string;
  message?: string;
  idempotencyKey: string;
}

/** Confirmed write receipt — matches Management Pending Review intake. */
export interface BusinessOnboardingSubmitReceipt {
  applicationId: string;
  status: "Pending Review";
  submittedAt: string;
  /** True on first create; false on identical server-side retry. */
  created: boolean;
}

export type BusinessOnboardingSubmitErrorKind =
  | "validation"
  | "failed_precondition"
  | "network_uncertain"
  | "network"
  | "invalid_receipt"
  | "key_conflict"
  | "details_changed_after_uncertain"
  | "unknown";

export class BusinessOnboardingSubmitError extends Error {
  readonly kind: BusinessOnboardingSubmitErrorKind;
  readonly code?: string;

  constructor(
    kind: BusinessOnboardingSubmitErrorKind,
    message: string,
    code?: string,
  ) {
    super(message);
    this.name = "BusinessOnboardingSubmitError";
    this.kind = kind;
    this.code = code;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ZAMBIAN_PHONE = /^\+260\d{9}$/;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_NAME = 200;
const MAX_ADDRESS = 500;
const MAX_MESSAGE = 2000;
const MAX_AGENTS = 100000;
const MAX_IDEMPOTENCY_KEY = 128;
const MIN_IDEMPOTENCY_KEY = 8;

const RECEIPT_STATUS = "Pending Review" as const;

/** Matches backend BUSINESS_ONBOARDING_SUBMIT_IDEMPOTENCY_TTL_MS. */
export const BUSINESS_ONBOARDING_SUBMIT_IDEMPOTENCY_TTL_MS =
  24 * 60 * 60 * 1000;

/**
 * localStorage key for the active submit intent (survives page refresh).
 * See file header for stored fields and PII policy.
 */
export const BUSINESS_ONBOARDING_SUBMIT_INTENT_STORAGE_KEY =
  "tb_biz_onboarding_submit_intent_v1";

/** Codes where the write may have succeeded before the client got a response. */
const UNCERTAIN_NETWORK_CODES = new Set([
  "deadline-exceeded",
  "unavailable",
  "cancelled",
  "unknown",
  "internal",
]);

export type BusinessOnboardingSubmitCallable = (
  data: BusinessOnboardingSubmitPayload,
) => Promise<{ data: unknown }>;

export interface BusinessOnboardingSubmitDeps {
  callSubmit?: BusinessOnboardingSubmitCallable;
  functions?: Functions;
  /** Prefer localStorage so refresh keeps the intent. Inject for tests. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  nowMs?: () => number;
  createIdempotencyKey?: () => string;
}

export interface SubmitBusinessOnboardingApplicationOptions {
  /**
   * When true, discard a prior uncertain intent with a different fingerprint
   * and start a new key. Required after the applicant acknowledges that the
   * earlier submission may already exist.
   */
  acknowledgePriorUncertain?: boolean;
}

interface PersistedSubmitIntent {
  idempotencyKey: string;
  fingerprintHash: string;
  state: "uncertain" | "confirmed";
  intentStartedAtMs: number;
  receipt?: BusinessOnboardingSubmitReceipt;
}

let inFlightFingerprintHash: string | null = null;

function getDefaultStorage(): Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
> | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Normalize phone the same way as backend normalizeZambianPhone.
 */
export function normalizeZambianPhoneForSubmit(value: string): string {
  let digits = value.trim().replace(/[\s\-()]/g, "");
  if (digits.startsWith("00")) {
    digits = `+${digits.slice(2)}`;
  }
  if (/^0\d{9}$/.test(digits)) {
    digits = `+260${digits.slice(1)}`;
  } else if (/^260\d{9}$/.test(digits)) {
    digits = `+${digits}`;
  }
  if (!ZAMBIAN_PHONE.test(digits)) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "phone must be a Zambian number in +260XXXXXXXXX format.",
    );
  }
  return digits;
}

/**
 * Opaque random idempotency key: [A-Za-z0-9_-]{8,128}.
 * Never derived from phone, email, or form contents.
 */
export function createOpaqueIdempotencyKey(): string {
  const bytes = new Uint8Array(24);
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  // 48 hex chars — URL-safe and within 8–128.
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function assertValidIdempotencyKey(value: string): string {
  const key = value.trim();
  if (
    key.length < MIN_IDEMPOTENCY_KEY ||
    key.length > MAX_IDEMPOTENCY_KEY ||
    !IDEMPOTENCY_KEY_PATTERN.test(key)
  ) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "idempotencyKey must be 8-128 URL-safe characters when provided.",
    );
  }
  return key;
}

/**
 * Build the exact allowlisted callable payload (omit empty optionals).
 * Callers add `idempotencyKey` separately via submit().
 */
export function buildBusinessOnboardingSubmitPayload(input: {
  fullName: string;
  businessName: string;
  phone: string;
  numberOfAgents: number;
  operatingCities: string[];
  locations: Array<{ city: string; address: string }>;
  providers: string[];
  email: string;
  message?: string;
}): Omit<BusinessOnboardingSubmitPayload, "idempotencyKey"> {
  const fullName = input.fullName.trim().replace(/\s+/g, " ");
  const businessName = input.businessName.trim().replace(/\s+/g, " ");

  if (!fullName) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "ownerFullName is required.",
    );
  }
  if (fullName.length > MAX_NAME) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "ownerFullName is too long.",
    );
  }
  if (!businessName) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "businessName is required.",
    );
  }
  if (businessName.length > MAX_NAME) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "businessName is too long.",
    );
  }

  const phone = normalizeZambianPhoneForSubmit(input.phone);

  if (
    typeof input.numberOfAgents !== "number" ||
    !Number.isSafeInteger(input.numberOfAgents) ||
    input.numberOfAgents < 1 ||
    input.numberOfAgents > MAX_AGENTS
  ) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "numberOfAgents must be an integer of at least 1.",
    );
  }

  const operatingCities = dedupeNonEmptyStrings(input.operatingCities);
  if (operatingCities.length === 0) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "operatingCities must include at least one city.",
    );
  }

  const locations = operatingCities.map((city) => {
    const row = input.locations.find((entry) => entry.city.trim() === city);
    const address = (row?.address ?? "").trim();
    if (!address) {
      throw new BusinessOnboardingSubmitError(
        "validation",
        `Please provide the business location address for ${city}.`,
      );
    }
    if (address.length > MAX_ADDRESS) {
      throw new BusinessOnboardingSubmitError(
        "validation",
        `locations address for ${city} is too long.`,
      );
    }
    return { city, address };
  });

  const providers = dedupeNonEmptyStrings(input.providers);
  if (providers.length === 0) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "selectedProviders must include at least one provider.",
    );
  }

  const emailRaw = (input.email ?? "").trim().toLowerCase();
  if (!emailRaw) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "email is required.",
    );
  }
  if (!EMAIL_PATTERN.test(emailRaw) || emailRaw.length > MAX_NAME) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "email must be a valid email address.",
    );
  }

  const payload: Omit<BusinessOnboardingSubmitPayload, "idempotencyKey"> = {
    fullName,
    businessName,
    phone,
    numberOfAgents: input.numberOfAgents,
    operatingCities,
    locations,
    providers,
    email: emailRaw,
  };

  const messageRaw = (input.message ?? "").trim();
  if (messageRaw) {
    if (messageRaw.length > MAX_MESSAGE) {
      throw new BusinessOnboardingSubmitError(
        "validation",
        "additionalInformation is too long.",
      );
    }
    payload.message = messageRaw;
  }

  return payload;
}

/**
 * Canonical string used only to derive a local fingerprint hash.
 * Never persisted and never sent to Firebase.
 */
export function canonicalBusinessOnboardingPayloadForFingerprint(
  payload: Omit<BusinessOnboardingSubmitPayload, "idempotencyKey">,
): string {
  const cityLocations: Record<string, string> = {};
  for (const city of [...payload.operatingCities].sort()) {
    const row = payload.locations.find((entry) => entry.city === city);
    cityLocations[city] = row?.address ?? "";
  }
  return JSON.stringify({
    ownerFullName: payload.fullName,
    businessName: payload.businessName,
    email: payload.email,
    phone: payload.phone,
    operatingCities: payload.operatingCities,
    cityLocations,
    numberOfAgents: payload.numberOfAgents,
    selectedProviders: payload.providers,
    businessType: null,
    pacraRegistrationNumber: null,
    additionalInformation: payload.message ?? null,
  });
}

/** @deprecated Use hashBusinessOnboardingPayloadFingerprint — kept for tests. */
export function fingerprintBusinessOnboardingPayload(
  payload: Omit<BusinessOnboardingSubmitPayload, "idempotencyKey">,
): string {
  return canonicalBusinessOnboardingPayloadForFingerprint(payload);
}

/**
 * SHA-256 hex of the validated payload. Stored locally for intent matching;
 * never sent to Firebase.
 */
export async function hashBusinessOnboardingPayloadFingerprint(
  payload: Omit<BusinessOnboardingSubmitPayload, "idempotencyKey">,
): Promise<string> {
  const canonical = canonicalBusinessOnboardingPayloadForFingerprint(payload);
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.subtle?.digest === "function"
  ) {
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(canonical),
    );
    return Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  // Node unit tests without Web Crypto SubtleCrypto.
  if (
    typeof process !== "undefined" &&
    typeof process.versions?.node === "string"
  ) {
    const nodeCrypto = "node:crypto";
    const { createHash } = await import(/* @vite-ignore */ nodeCrypto);
    return createHash("sha256").update(canonical, "utf8").digest("hex");
  }
  throw new BusinessOnboardingSubmitError(
    "unknown",
    "SHA-256 hashing is unavailable in this environment.",
  );
}

export function isValidBusinessOnboardingReceipt(
  data: unknown,
): data is BusinessOnboardingSubmitReceipt {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return false;
  }
  const row = data as Record<string, unknown>;
  return (
    typeof row.applicationId === "string" &&
    row.applicationId.length > 0 &&
    typeof row.submittedAt === "string" &&
    row.submittedAt.length > 0 &&
    row.status === RECEIPT_STATUS &&
    typeof row.created === "boolean"
  );
}

/**
 * Shape the Management Super Admin list/detail `websiteData` expects after write.
 * Used for contract compatibility checks (not sent as the callable body).
 */
export function toManagementWebsiteDataShape(
  payload: Omit<BusinessOnboardingSubmitPayload, "idempotencyKey">,
  receipt: BusinessOnboardingSubmitReceipt,
): {
  ownerFullName: string;
  businessName: string;
  email: string;
  phone: string;
  operatingCities: string[];
  cityLocations: Record<string, string>;
  numberOfAgents: number;
  selectedProviders: string[];
  additionalInformation?: string;
  submittedAt: string;
} {
  const cityLocations: Record<string, string> = {};
  for (const location of payload.locations) {
    cityLocations[location.city] = location.address;
  }
  const shape = {
    ownerFullName: payload.fullName,
    businessName: payload.businessName,
    email: payload.email,
    phone: payload.phone,
    operatingCities: payload.operatingCities,
    cityLocations,
    numberOfAgents: payload.numberOfAgents,
    selectedProviders: payload.providers,
    submittedAt: receipt.submittedAt,
  };
  if (payload.message) {
    return { ...shape, additionalInformation: payload.message };
  }
  return shape;
}

function dedupeNonEmptyStrings(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function readIntent(
  storage: Pick<Storage, "getItem"> | null,
): PersistedSubmitIntent | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(BUSINESS_ONBOARDING_SUBMIT_INTENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const row = parsed as Record<string, unknown>;
    if (
      typeof row.idempotencyKey !== "string" ||
      typeof row.fingerprintHash !== "string" ||
      (row.state !== "uncertain" && row.state !== "confirmed") ||
      typeof row.intentStartedAtMs !== "number"
    ) {
      return null;
    }
    const intent: PersistedSubmitIntent = {
      idempotencyKey: row.idempotencyKey,
      fingerprintHash: row.fingerprintHash,
      state: row.state,
      intentStartedAtMs: row.intentStartedAtMs,
    };
    if (row.receipt !== undefined) {
      if (!isValidBusinessOnboardingReceipt(row.receipt)) {
        return null;
      }
      intent.receipt = row.receipt;
    }
    return intent;
  } catch {
    return null;
  }
}

function writeIntent(
  storage: Pick<Storage, "setItem"> | null,
  intent: PersistedSubmitIntent,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      BUSINESS_ONBOARDING_SUBMIT_INTENT_STORAGE_KEY,
      JSON.stringify(intent),
    );
  } catch {
    // Storage may be unavailable; in-flight mutex still applies.
  }
}

function clearIntent(
  storage: Pick<Storage, "removeItem"> | null,
): void {
  if (!storage) return;
  try {
    storage.removeItem(BUSINESS_ONBOARDING_SUBMIT_INTENT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function isIntentExpired(intent: PersistedSubmitIntent, nowMs: number): boolean {
  return nowMs - intent.intentStartedAtMs >= BUSINESS_ONBOARDING_SUBMIT_IDEMPOTENCY_TTL_MS;
}

function mapCallableError(err: unknown): BusinessOnboardingSubmitError {
  if (err instanceof BusinessOnboardingSubmitError) {
    return err;
  }

  if (err instanceof FirebaseError) {
    const code = err.code.replace(/^functions\//, "");
    if (code === "invalid-argument") {
      return new BusinessOnboardingSubmitError(
        "validation",
        err.message || "Please check your details and try again.",
        code,
      );
    }
    if (code === "already-exists") {
      return new BusinessOnboardingSubmitError(
        "key_conflict",
        "This submission key was already used with different application details. Your earlier application was not replaced. Keep your current details or contact TellerBud support — a new key was not issued automatically.",
        code,
      );
    }
    if (code === "failed-precondition") {
      return new BusinessOnboardingSubmitError(
        "failed_precondition",
        err.message ||
          "Business applications are temporarily unavailable. Please try again later.",
        code,
      );
    }
    if (UNCERTAIN_NETWORK_CODES.has(code)) {
      return new BusinessOnboardingSubmitError(
        "network_uncertain",
        "We could not confirm whether your application was saved. Retrying with the same details will reuse the same submission key so a duplicate is not created.",
        code,
      );
    }
    return new BusinessOnboardingSubmitError(
      "network",
      "We couldn’t submit your request. Please try again.",
      code,
    );
  }

  return new BusinessOnboardingSubmitError(
    "unknown",
    "We couldn’t submit your request. Please try again.",
  );
}

async function resolveCallable(
  deps: BusinessOnboardingSubmitDeps,
): Promise<BusinessOnboardingSubmitCallable> {
  if (deps.callSubmit) {
    return deps.callSubmit;
  }
  const functions =
    deps.functions ??
    (await import("../firebase")).firebaseFunctions;
  const callable = httpsCallable<
    BusinessOnboardingSubmitPayload,
    unknown
  >(functions, "submitBusinessOnboardingApplication");
  return (data) => callable(data);
}

/**
 * Submit (or reconcile) a website Business Onboarding application with
 * server-side idempotency.
 */
export async function submitBusinessOnboardingApplication(
  input: {
    fullName: string;
    businessName: string;
    phone: string;
    numberOfAgents: number;
    operatingCities: string[];
    locations: Array<{ city: string; address: string }>;
    providers: string[];
    email: string;
    message?: string;
  },
  deps: BusinessOnboardingSubmitDeps = {},
  options: SubmitBusinessOnboardingApplicationOptions = {},
): Promise<BusinessOnboardingSubmitReceipt> {
  const basePayload = buildBusinessOnboardingSubmitPayload(input);
  const fingerprintHash =
    await hashBusinessOnboardingPayloadFingerprint(basePayload);
  const storage =
    deps.storage === undefined ? getDefaultStorage() : deps.storage;
  const nowMs = (deps.nowMs ?? Date.now)();
  const createKey = deps.createIdempotencyKey ?? createOpaqueIdempotencyKey;

  let intent = readIntent(storage);

  if (intent && isIntentExpired(intent, nowMs)) {
    // After the 24h window the server may create a new application for the
    // same key; start a fresh opaque key instead of reusing the expired one.
    clearIntent(storage);
    intent = null;
  }

  if (
    intent &&
    intent.fingerprintHash !== fingerprintHash &&
    intent.state === "uncertain" &&
    !options.acknowledgePriorUncertain
  ) {
    throw new BusinessOnboardingSubmitError(
      "details_changed_after_uncertain",
      "Your earlier submission may already exist under different details. Confirm that you want to start a new application before continuing.",
    );
  }

  if (
    intent &&
    intent.fingerprintHash !== fingerprintHash &&
    (intent.state === "confirmed" || options.acknowledgePriorUncertain)
  ) {
    clearIntent(storage);
    intent = null;
  }

  if (
    intent &&
    intent.fingerprintHash === fingerprintHash &&
    intent.state === "confirmed" &&
    intent.receipt
  ) {
    // Local confirmation of the original submission (created:false semantics).
    return { ...intent.receipt, created: false };
  }

  let idempotencyKey: string;
  if (intent && intent.fingerprintHash === fingerprintHash) {
    idempotencyKey = assertValidIdempotencyKey(intent.idempotencyKey);
  } else {
    idempotencyKey = assertValidIdempotencyKey(createKey());
    intent = {
      idempotencyKey,
      fingerprintHash,
      state: "uncertain",
      intentStartedAtMs: nowMs,
    };
    // Persist key + fingerprint before the network call so a refresh mid-flight
    // still retries the same opaque key (not a fresh create).
    writeIntent(storage, intent);
  }

  if (inFlightFingerprintHash === fingerprintHash) {
    throw new BusinessOnboardingSubmitError(
      "validation",
      "Your application is already being submitted. Please wait.",
    );
  }

  const callablePayload: BusinessOnboardingSubmitPayload = {
    ...basePayload,
    idempotencyKey,
  };

  inFlightFingerprintHash = fingerprintHash;
  try {
    const callSubmit = await resolveCallable(deps);
    const result = await callSubmit(callablePayload);
    if (!isValidBusinessOnboardingReceipt(result.data)) {
      throw new BusinessOnboardingSubmitError(
        "invalid_receipt",
        "We couldn’t confirm your application. Please try again.",
      );
    }
    const receipt = result.data;
    writeIntent(storage, {
      idempotencyKey,
      fingerprintHash,
      state: "confirmed",
      intentStartedAtMs: intent.intentStartedAtMs,
      receipt,
    });
    return receipt;
  } catch (err: unknown) {
    const mapped = mapCallableError(err);
    if (mapped.kind === "network_uncertain") {
      writeIntent(storage, {
        idempotencyKey,
        fingerprintHash,
        state: "uncertain",
        intentStartedAtMs: intent.intentStartedAtMs,
      });
    }
    // key_conflict: keep the existing intent/key — do not claim success or
    // silently mint a replacement key.
    throw mapped;
  } finally {
    if (inFlightFingerprintHash === fingerprintHash) {
      inFlightFingerprintHash = null;
    }
  }
}

/** Test helper — clears in-flight mutex between cases. */
export function resetBusinessOnboardingSubmitMutexForTests(): void {
  inFlightFingerprintHash = null;
}

/** Test helper — clears persisted intent. */
export function clearBusinessOnboardingSubmitIntentForTests(
  storage: Pick<Storage, "removeItem"> | null,
): void {
  clearIntent(storage);
}

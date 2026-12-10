import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { FirebaseError } from "firebase/app";

import {
  BUSINESS_ONBOARDING_SUBMIT_IDEMPOTENCY_TTL_MS,
  BUSINESS_ONBOARDING_SUBMIT_INTENT_STORAGE_KEY,
  BusinessOnboardingSubmitError,
  buildBusinessOnboardingSubmitPayload,
  clearBusinessOnboardingSubmitIntentForTests,
  createOpaqueIdempotencyKey,
  hashBusinessOnboardingPayloadFingerprint,
  isValidBusinessOnboardingReceipt,
  normalizeZambianPhoneForSubmit,
  resetBusinessOnboardingSubmitMutexForTests,
  submitBusinessOnboardingApplication,
  toManagementWebsiteDataShape,
  type BusinessOnboardingSubmitPayload,
  type BusinessOnboardingSubmitReceipt,
} from "./businessOnboardingSubmitService.ts";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function validInput(overrides: Partial<ReturnType<typeof baseInput>> = {}) {
  return { ...baseInput(), ...overrides };
}

function baseInput() {
  return {
    fullName: "  Chileshe   Mwape ",
    businessName: " Mwape Agents ",
    phone: "0773797544",
    numberOfAgents: 3,
    operatingCities: ["Lusaka", "Kitwe"],
    locations: [
      { city: "Lusaka", address: "Plot 1 Cairo Road" },
      { city: "Kitwe", address: "Shop 2 Independence Ave" },
    ],
    providers: ["Airtel", "MTN"],
    email: " Owner@Example.Com ",
    message: " Prefer morning visits ",
  };
}

const confirmedReceipt = (
  overrides: Partial<BusinessOnboardingSubmitReceipt> = {},
): BusinessOnboardingSubmitReceipt => ({
  applicationId: "app_website_abc123",
  status: "Pending Review",
  submittedAt: "2026-04-01T10:00:00.000Z",
  created: true,
  ...overrides,
});

beforeEach(() => {
  resetBusinessOnboardingSubmitMutexForTests();
});

describe("buildBusinessOnboardingSubmitPayload", () => {
  it("builds the allowlisted callable fields for a valid form", () => {
    const payload = buildBusinessOnboardingSubmitPayload(validInput());
    assert.deepEqual(payload, {
      fullName: "Chileshe Mwape",
      businessName: "Mwape Agents",
      phone: "+260773797544",
      numberOfAgents: 3,
      operatingCities: ["Lusaka", "Kitwe"],
      locations: [
        { city: "Lusaka", address: "Plot 1 Cairo Road" },
        { city: "Kitwe", address: "Shop 2 Independence Ave" },
      ],
      providers: ["Airtel", "MTN"],
      email: "owner@example.com",
      message: "Prefer morning visits",
    });
  });

  it("rejects missing required fields and invalid phone", () => {
    assert.throws(
      () =>
        buildBusinessOnboardingSubmitPayload({
          ...validInput(),
          fullName: " ",
        }),
      (err: unknown) =>
        err instanceof BusinessOnboardingSubmitError &&
        err.kind === "validation",
    );
    assert.throws(() => normalizeZambianPhoneForSubmit("12345"));
  });

  it("requires email and sends it as the websiteData.email field name", () => {
    assert.throws(
      () =>
        buildBusinessOnboardingSubmitPayload({
          ...validInput(),
          email: "   ",
        }),
      (err: unknown) =>
        err instanceof BusinessOnboardingSubmitError &&
        err.kind === "validation" &&
        /email is required/i.test(err.message),
    );
    const payload = buildBusinessOnboardingSubmitPayload(validInput());
    assert.equal(payload.email, "owner@example.com");
    assert.equal(
      Object.prototype.hasOwnProperty.call(payload, "ownerEmail"),
      false,
    );
    const shape = toManagementWebsiteDataShape(
      payload,
      confirmedReceipt(),
    );
    assert.equal(shape.email, "owner@example.com");
  });
});

describe("receipt + Management websiteData shape", () => {
  it("requires created on receipts", () => {
    assert.equal(isValidBusinessOnboardingReceipt(confirmedReceipt()), true);
    assert.equal(
      isValidBusinessOnboardingReceipt({
        applicationId: "x",
        status: "Pending Review",
        submittedAt: "2026-04-01T10:00:00.000Z",
      }),
      false,
    );
  });

  it("maps payload+receipt to Management list/detail websiteData fields", () => {
    const payload = buildBusinessOnboardingSubmitPayload(validInput());
    const shape = toManagementWebsiteDataShape(payload, confirmedReceipt());
    assert.equal(shape.ownerFullName, "Chileshe Mwape");
    assert.deepEqual(shape.cityLocations, {
      Lusaka: "Plot 1 Cairo Road",
      Kitwe: "Shop 2 Independence Ave",
    });
    assert.deepEqual(shape.selectedProviders, ["Airtel", "MTN"]);
  });
});

describe("opaque idempotency keys", () => {
  it("creates URL-safe keys that are not derived from phone/email", () => {
    const key = createOpaqueIdempotencyKey();
    assert.match(key, /^[A-Za-z0-9_-]{8,128}$/);
    assert.equal(key.includes("260773797544"), false);
    assert.equal(key.toLowerCase().includes("owner@example.com"), false);
  });
});

describe("submitBusinessOnboardingApplication with server idempotency", () => {
  it("first submit sends idempotencyKey and returns created:true", async () => {
    const storage = memoryStorage();
    clearBusinessOnboardingSubmitIntentForTests(storage);
    let seen: BusinessOnboardingSubmitPayload | null = null;

    const receipt = await submitBusinessOnboardingApplication(
      validInput(),
      {
        storage,
        createIdempotencyKey: () => "idem_key_first_01",
        callSubmit: async (payload) => {
          seen = payload;
          return { data: confirmedReceipt({ created: true }) };
        },
      },
    );

    assert.equal(seen?.idempotencyKey, "idem_key_first_01");
    assert.equal("fingerprint" in (seen as object), false);
    assert.equal(receipt.created, true);
    assert.equal(receipt.applicationId, "app_website_abc123");

    const persisted = JSON.parse(
      storage.getItem(BUSINESS_ONBOARDING_SUBMIT_INTENT_STORAGE_KEY)!,
    );
    assert.equal(persisted.idempotencyKey, "idem_key_first_01");
    assert.equal(persisted.state, "confirmed");
    assert.equal(typeof persisted.fingerprintHash, "string");
    assert.equal(persisted.fingerprintHash.includes("+260"), false);
    assert.equal(JSON.stringify(persisted).includes("Chileshe"), false);
  });

  it("reuses the same key after network ambiguity and page-reload (storage)", async () => {
    const storage = memoryStorage();
    clearBusinessOnboardingSubmitIntentForTests(storage);
    const keysSeen: string[] = [];
    let attempt = 0;

    await assert.rejects(
      () =>
        submitBusinessOnboardingApplication(validInput(), {
          storage,
          createIdempotencyKey: () => "idem_key_retry_01",
          callSubmit: async (payload) => {
            keysSeen.push(payload.idempotencyKey);
            throw new FirebaseError(
              "functions/deadline-exceeded",
              "Deadline exceeded.",
            );
          },
        }),
      (err: unknown) =>
        err instanceof BusinessOnboardingSubmitError &&
        err.kind === "network_uncertain",
    );

    // Simulate page reload: mutex cleared, same localStorage intent remains.
    resetBusinessOnboardingSubmitMutexForTests();

    const receipt = await submitBusinessOnboardingApplication(validInput(), {
      storage,
      createIdempotencyKey: () => "idem_key_should_not_use",
      callSubmit: async (payload) => {
        keysSeen.push(payload.idempotencyKey);
        attempt += 1;
        return {
          data: confirmedReceipt({
            created: false,
            applicationId: "app_website_abc123",
          }),
        };
      },
    });

    assert.deepEqual(keysSeen, ["idem_key_retry_01", "idem_key_retry_01"]);
    assert.equal(attempt, 1);
    assert.equal(receipt.created, false);
    assert.equal(receipt.applicationId, "app_website_abc123");
  });

  it("treats created:false as the original successful submission", async () => {
    const storage = memoryStorage();
    clearBusinessOnboardingSubmitIntentForTests(storage);

    const first = await submitBusinessOnboardingApplication(validInput(), {
      storage,
      createIdempotencyKey: () => "idem_key_created_f",
      callSubmit: async () => ({
        data: confirmedReceipt({ created: true }),
      }),
    });
    assert.equal(first.created, true);

    const second = await submitBusinessOnboardingApplication(validInput(), {
      storage,
      createIdempotencyKey: () => "idem_key_unused",
      callSubmit: async () => {
        throw new Error("should not call Firebase again for confirmed intent");
      },
    });

    assert.equal(second.applicationId, first.applicationId);
    assert.equal(second.created, false);
    assert.equal(second.status, "Pending Review");
  });

  it("explains changed details after uncertain before allowing a new key", async () => {
    const storage = memoryStorage();
    clearBusinessOnboardingSubmitIntentForTests(storage);
    const keys: string[] = [];
    let keySeq = 0;

    await assert.rejects(
      () =>
        submitBusinessOnboardingApplication(validInput(), {
          storage,
          createIdempotencyKey: () => `idem_key_change_${++keySeq}`,
          callSubmit: async (payload) => {
            keys.push(payload.idempotencyKey);
            throw new FirebaseError("functions/unavailable", "Unavailable");
          },
        }),
      (err: unknown) =>
        err instanceof BusinessOnboardingSubmitError &&
        err.kind === "network_uncertain",
    );

    await assert.rejects(
      () =>
        submitBusinessOnboardingApplication(
          validInput({ businessName: "Different Business Ltd" }),
          {
            storage,
            createIdempotencyKey: () => `idem_key_change_${++keySeq}`,
            callSubmit: async (payload) => {
              keys.push(payload.idempotencyKey);
              return { data: confirmedReceipt() };
            },
          },
        ),
      (err: unknown) =>
        err instanceof BusinessOnboardingSubmitError &&
        err.kind === "details_changed_after_uncertain",
    );

    assert.deepEqual(keys, ["idem_key_change_1"]);

    const receipt = await submitBusinessOnboardingApplication(
      validInput({ businessName: "Different Business Ltd" }),
      {
        storage,
        createIdempotencyKey: () => `idem_key_change_${++keySeq}`,
        callSubmit: async (payload) => {
          keys.push(payload.idempotencyKey);
          return {
            data: confirmedReceipt({
              applicationId: "app_new_after_ack",
              created: true,
            }),
          };
        },
      },
      { acknowledgePriorUncertain: true },
    );

    assert.equal(receipt.applicationId, "app_new_after_ack");
    assert.deepEqual(keys, ["idem_key_change_1", "idem_key_change_2"]);
  });

  it("handles already-exists key conflict without claiming success or replacing the key", async () => {
    const storage = memoryStorage();
    clearBusinessOnboardingSubmitIntentForTests(storage);

    await assert.rejects(
      () =>
        submitBusinessOnboardingApplication(validInput(), {
          storage,
          createIdempotencyKey: () => "idem_key_conflict_1",
          callSubmit: async () => {
            throw new FirebaseError(
              "functions/already-exists",
              "idempotencyKey was already used with different application details.",
            );
          },
        }),
      (err: unknown) =>
        err instanceof BusinessOnboardingSubmitError &&
        err.kind === "key_conflict" &&
        /not replaced/i.test(err.message),
    );

    const persisted = JSON.parse(
      storage.getItem(BUSINESS_ONBOARDING_SUBMIT_INTENT_STORAGE_KEY)!,
    );
    assert.equal(persisted.idempotencyKey, "idem_key_conflict_1");
    assert.notEqual(persisted.state, "confirmed");
    assert.equal(persisted.receipt, undefined);
  });

  it("starts a new key after the client 24-hour idempotency window", async () => {
    const storage = memoryStorage();
    clearBusinessOnboardingSubmitIntentForTests(storage);
    const keys: string[] = [];
    let now = 1_700_000_000_000;

    await submitBusinessOnboardingApplication(validInput(), {
      storage,
      nowMs: () => now,
      createIdempotencyKey: () => "idem_key_day_one",
      callSubmit: async (payload) => {
        keys.push(payload.idempotencyKey);
        return { data: confirmedReceipt({ created: true }) };
      },
    });

    // Within TTL: local confirmed receipt, no new Firebase call / same intent.
    now += BUSINESS_ONBOARDING_SUBMIT_IDEMPOTENCY_TTL_MS - 60_000;
    const within = await submitBusinessOnboardingApplication(validInput(), {
      storage,
      nowMs: () => now,
      createIdempotencyKey: () => "idem_key_should_stay",
      callSubmit: async (payload) => {
        keys.push(payload.idempotencyKey);
        return { data: confirmedReceipt({ created: false }) };
      },
    });
    assert.equal(within.created, false);
    assert.deepEqual(keys, ["idem_key_day_one"]);

    // Past TTL: client expires the intent; a new opaque key is used (server
    // would also allow a new create for the old key after 24h).
    now += 120_000;
    const after = await submitBusinessOnboardingApplication(validInput(), {
      storage,
      nowMs: () => now,
      createIdempotencyKey: () => "idem_key_day_two",
      callSubmit: async (payload) => {
        keys.push(payload.idempotencyKey);
        return {
          data: confirmedReceipt({
            applicationId: "app_after_ttl",
            created: true,
            submittedAt: "2026-04-02T10:00:00.000Z",
          }),
        };
      },
    });

    assert.equal(after.created, true);
    assert.equal(after.applicationId, "app_after_ttl");
    assert.deepEqual(keys, ["idem_key_day_one", "idem_key_day_two"]);
  });

  it("does not send the client fingerprint hash to Firebase", async () => {
    const storage = memoryStorage();
    clearBusinessOnboardingSubmitIntentForTests(storage);
    const payload = buildBusinessOnboardingSubmitPayload(validInput());
    const hash = await hashBusinessOnboardingPayloadFingerprint(payload);

    let sent: BusinessOnboardingSubmitPayload | null = null;
    await submitBusinessOnboardingApplication(validInput(), {
      storage,
      createIdempotencyKey: () => "idem_key_no_fp_01",
      callSubmit: async (body) => {
        sent = body;
        return { data: confirmedReceipt() };
      },
    });

    assert.ok(sent);
    assert.equal(
      Object.prototype.hasOwnProperty.call(sent, "fingerprint"),
      false,
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(sent, "requestFingerprint"),
      false,
    );
    assert.equal(JSON.stringify(sent).includes(hash), false);
  });
});

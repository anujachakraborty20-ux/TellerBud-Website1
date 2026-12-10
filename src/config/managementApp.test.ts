import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  PUBLIC_LOGIN_PATH,
  isPublicLoginPath,
  resolveManagementAppLoginDestination,
} from "./managementApp.ts";
import { LOGIN_URL } from "./site.ts";

describe("public login entry", () => {
  it("uses /login as the website Login path", () => {
    assert.equal(PUBLIC_LOGIN_PATH, "/login");
    assert.equal(LOGIN_URL, "/login");
    assert.equal(isPublicLoginPath("/login"), true);
    assert.equal(isPublicLoginPath("/login/"), true);
    assert.equal(isPublicLoginPath("/"), false);
  });
});

describe("resolveManagementAppLoginDestination", () => {
  it("builds the Management App main /login URL without portal query", () => {
    const result = resolveManagementAppLoginDestination(
      "https://mgmt.example.com/",
      { websiteOrigin: "https://www.tellerbud.com" },
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.url, "https://mgmt.example.com/login");
    assert.equal(result.url.includes("portal="), false);
  });

  it("resolves the verified production Management App host to /login", () => {
    const result = resolveManagementAppLoginDestination(
      "https://tellerbud-management.web.app",
      { websiteOrigin: "https://www.tellerbud.com" },
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.baseUrl, "https://tellerbud-management.web.app");
    assert.equal(result.url, "https://tellerbud-management.web.app/login");
    assert.equal(result.url.includes("portal="), false);
    assert.equal(result.url.includes("localhost"), false);
  });

  it("reports missing configuration instead of inventing a host", () => {
    const result = resolveManagementAppLoginDestination("", {
      websiteOrigin: "https://www.tellerbud.com",
    });
    assert.deepEqual(result, { ok: false, reason: "missing" });
  });

  it("rejects invalid and self-redirect hosts", () => {
    const invalid = resolveManagementAppLoginDestination("not a url");
    assert.equal(invalid.ok, false);

    const ftp = resolveManagementAppLoginDestination("ftp://mgmt.example.com");
    assert.equal(ftp.ok, false);
    if (!ftp.ok) {
      assert.equal(ftp.reason, "invalid");
    }

    const loop = resolveManagementAppLoginDestination(
      "https://www.tellerbud.com",
      { websiteOrigin: "https://www.tellerbud.com" },
    );
    assert.equal(loop.ok, false);
    if (!loop.ok) {
      assert.equal(loop.reason, "self_redirect");
    }
  });
});

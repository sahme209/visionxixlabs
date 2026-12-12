import { describe, expect, it } from "vitest";
import { isServiceAccountEmail, rotatedKeyOwner, serviceAccountEmail, validateServiceAccount, MAX_SERVICE_ACCOUNTS } from "../serviceAccounts";

describe("service accounts", () => {
  it("makes a reserved address that is recognised and never a real mailbox", () => {
    const e = serviceAccountEmail("saABC");
    expect(e).toBe("svc-saabc@service-account.v19.invalid");
    expect(isServiceAccountEmail(e)).toBe(true);
    expect(isServiceAccountEmail("dana@example.com")).toBe(false);
    expect(isServiceAccountEmail(null)).toBe(false);
  });
  it("defaults to operator and never allows owner or admin", () => {
    expect(validateServiceAccount({ name: "release-pipeline" }, { names: [], active: 0 })).toEqual({ ok: true, value: { name: "release-pipeline", role: "operator" } });
    expect(validateServiceAccount({ name: "x-bot", role: "admin" }, { names: [], active: 0 })).toEqual({ ok: false, error: "role_not_allowed" });
    expect(validateServiceAccount({ name: "x-bot", role: "owner" }, { names: [], active: 0 })).toEqual({ ok: false, error: "role_not_allowed" });
  });
  it("refuses bad names, duplicates and too many", () => {
    expect(validateServiceAccount({ name: "ab" }, { names: [], active: 0 })).toEqual({ ok: false, error: "name_invalid" });
    expect(validateServiceAccount({ name: "<script>" }, { names: [], active: 0 })).toEqual({ ok: false, error: "name_invalid" });
    expect(validateServiceAccount({ name: "CI Bot" }, { names: ["ci bot"], active: 1 })).toEqual({ ok: false, error: "name_taken" });
    expect(validateServiceAccount({ name: "ci" + "x" }, { names: [], active: MAX_SERVICE_ACCOUNTS })).toEqual({ ok: false, error: "too_many_service_accounts" });
  });
  it("a rotated service account key stays with the service account", () => {
    expect(rotatedKeyOwner(serviceAccountEmail("sa1"), "admin@example.com")).toBe(serviceAccountEmail("sa1"));
    expect(rotatedKeyOwner("dana@example.com", "admin@example.com")).toBe("admin@example.com");
  });
});

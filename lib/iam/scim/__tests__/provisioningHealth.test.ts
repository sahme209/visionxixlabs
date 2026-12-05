import { describe, expect, it } from "vitest";
import { provisioningHealth, type ScimKeyFacts } from "../provisioningHealth";

const now = new Date("2026-12-05T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const key = (k: Partial<ScimKeyFacts> = {}): ScimKeyFacts => ({ name: "Okta SCIM", scopes: ["scim:provision"], expiresAt: null, revokedAt: null, lastUsedAt: daysAgo(0), ...k });
const base = { activePeople: 0, deprovisionedPeople: 0, lastChangeAt: null, now };

describe("SCIM provisioning health", () => {
  it("is off when nothing was ever set up, and ignores keys without the SCIM scope", () => {
    expect(provisioningHealth({ ...base, keys: [key({ scopes: ["audit:read"] })] })).toMatchObject({ level: "off", headline: "Not set up" });
  });

  it("is connected when a working key was used recently", () => {
    const h = provisioningHealth({ ...base, keys: [key()], activePeople: 4, lastChangeAt: daysAgo(1) });
    expect(h).toMatchObject({ level: "ok", headline: "Connected" });
    expect(h.notes).toEqual(["Last change received 2026-12-04."]);
  });

  it("needs attention when every SCIM key is revoked or expired but people were provisioned: leavers would keep access", () => {
    const h = provisioningHealth({ ...base, activePeople: 3, keys: [key({ revokedAt: daysAgo(2) }), key({ expiresAt: daysAgo(1) })] });
    expect(h).toMatchObject({ level: "attention", headline: "No working SCIM key" });
    expect(h.notes.join(" ")).toContain("keeps access");
  });

  it("warns 14 days before the longest-lasting key expires, not before a shorter one", () => {
    const soon = provisioningHealth({ ...base, keys: [key({ expiresAt: new Date("2026-12-15T00:00:00Z") })] });
    expect(soon.level).toBe("attention");
    expect(soon.notes[0]).toContain("expires on 2026-12-15");
    const covered = provisioningHealth({ ...base, keys: [key({ expiresAt: new Date("2026-12-15T00:00:00Z") }), key({ name: "New", expiresAt: null })] });
    expect(covered.level).toBe("ok");
  });

  it("flags a key the identity provider never used, and only notes a quiet directory", () => {
    expect(provisioningHealth({ ...base, keys: [key({ lastUsedAt: null })] })).toMatchObject({ level: "attention" });
    const quiet = provisioningHealth({ ...base, keys: [key({ lastUsedAt: daysAgo(10) })] });
    expect(quiet.level).toBe("ok");
    expect(quiet.notes[0]).toContain("last connected on 2026-11-25");
  });
});

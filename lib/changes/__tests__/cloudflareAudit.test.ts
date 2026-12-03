import { describe, expect, it } from "vitest";
import { environmentForScope, normalizeEvent } from "../observedChange";

const ACCT = "0123456789ABCDEF0123456789abcdef";
const v2 = { AuditLogID: "a1", AccountID: ACCT, ActionTimestamp: "2026-12-03T10:00:00Z", ActionType: "update", ActionResult: "success", ActorEmail: "ops@corp.com", ActorID: "u1", ResourceProduct: "dns", ResourceType: "dns_record", ResourceID: "r9", ZoneName: "corp.com" };

describe("cloudflare_audit normalizer", () => {
  it("normalizes an audit_logs_v2 change to the account scope", () => {
    expect(normalizeEvent("cloudflare_audit", v2)).toEqual({ provider: "cloudflare_audit", eventId: "a1", occurredAt: new Date("2026-12-03T10:00:00Z"), actor: "ops@corp.com", action: "cloudflare:dns.update", resource: "corp.com/dns_record/r9", scope: `cf-${ACCT.toLowerCase()}` });
  });

  it("reads the older audit_logs dataset", () => {
    const e = normalizeEvent("cloudflare_audit", { ID: "b1", When: "2026-12-03T10:00:00Z", ActionType: "delete", ActionResult: true, ActorID: "u2", ResourceType: "zone", ResourceID: "z1", OwnerID: ACCT });
    expect(e).toEqual(expect.objectContaining({ eventId: "b1", actor: "u2", action: "cloudflare:delete", resource: "zone/z1", scope: `cf-${ACCT.toLowerCase()}` }));
  });

  it("skips reads, logins, failures and records without a valid account", () => {
    expect(normalizeEvent("cloudflare_audit", { ...v2, ActionType: "view" })).toBeNull();
    expect(normalizeEvent("cloudflare_audit", { ...v2, ActionType: "login" })).toBeNull();
    expect(normalizeEvent("cloudflare_audit", { ...v2, ActionResult: "failure" })).toBeNull();
    expect(normalizeEvent("cloudflare_audit", { ...v2, ActionResult: false })).toBeNull();
    expect(normalizeEvent("cloudflare_audit", { ...v2, AccountID: "acme" })).toBeNull();
    expect(normalizeEvent("cloudflare_audit", { ...v2, AuditLogID: undefined })).toBeNull();
  });

  it("matches an environment tagged cloud:cf-<account>", () => {
    const e = normalizeEvent("cloudflare_audit", v2)!;
    expect(environmentForScope([{ id: "prod", tags: [`cloud:cf-${ACCT.toLowerCase()}`] }], e.scope)).toBe("prod");
  });
});

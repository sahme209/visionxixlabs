import { describe, expect, it, vi, beforeEach } from "vitest";
import { domainChangeSummary, emailAllowed, emailDomainOf, membersOutside, parseEmailDomains, MAX_EMAIL_DOMAINS } from "../emailDomainPolicy";

describe("parseEmailDomains", () => {
  it("reads what an owner types: commas, spaces, new lines, @ and *. prefixes, duplicates", () => {
    expect(parseEmailDomains("Example.com, @acme.co.uk\n*.corp.example.org; example.com")).toEqual({ ok: true, domains: ["example.com", "acme.co.uk", "corp.example.org"] });
    expect(parseEmailDomains(["a.io", "b.io"])).toEqual({ ok: true, domains: ["a.io", "b.io"] });
    expect(parseEmailDomains("")).toEqual({ ok: true, domains: [] });
  });
  it("refuses entries that aren't domains, naming the entry", () => {
    expect(parseEmailDomains("example.com, localhost")).toEqual({ ok: false, error: "domain_invalid", entry: "localhost" });
    expect(parseEmailDomains("user@example.com")).toMatchObject({ ok: false, error: "domain_invalid" });
    expect(parseEmailDomains("-bad.com")).toMatchObject({ ok: false, error: "domain_invalid" });
  });
  it("refuses more than the maximum", () => {
    const many = Array.from({ length: MAX_EMAIL_DOMAINS + 1 }, (_, i) => `d${i}.com`).join(",");
    expect(parseEmailDomains(many)).toEqual({ ok: false, error: "too_many_domains" });
  });
});

describe("emailAllowed", () => {
  it("allows anyone when the list is empty", () => expect(emailAllowed("x@gmail.com", [])).toBe(true));
  it("matches the domain and its subdomains, not lookalikes", () => {
    const list = ["example.com"];
    expect(emailAllowed("a@Example.com", list)).toBe(true);
    expect(emailAllowed("a@eu.example.com", list)).toBe(true);
    expect(emailAllowed("a@badexample.com", list)).toBe(false);
    expect(emailAllowed("a@example.com.evil.io", list)).toBe(false);
    expect(emailAllowed("not-an-email", list)).toBe(false);
  });
  it("uses the part after the last @", () => expect(emailDomainOf("a@b@example.com")).toBe("example.com"));
});

describe("membersOutside and summary", () => {
  it("lists members outside the list, none when the list is empty", () => {
    const m = [{ email: "a@example.com" }, { email: "b@gmail.com" }, { email: null }];
    expect(membersOutside(m, ["example.com"])).toEqual([{ email: "b@gmail.com" }, { email: null }]);
    expect(membersOutside(m, [])).toEqual([]);
  });
  it("says what changed", () => {
    expect(domainChangeSummary([], ["example.com"])).toBe("Allowed email domains for invitations changed from any domain to example.com");
  });
});

const db = vi.hoisted(() => ({ findUnique: vi.fn(), upsert: vi.fn() }));
const audit = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { workspaceEmailDomainPolicy: db } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: audit }));

describe("emailDomainPolicyServer", () => {
  beforeEach(() => { db.findUnique.mockReset(); db.upsert.mockReset().mockResolvedValue({}); audit.mockReset().mockResolvedValue(true); });

  it("refuses an invitation outside the list and fails closed when the list can't be read", async () => {
    const { checkInviteDomain } = await import("../emailDomainPolicyServer");
    db.findUnique.mockResolvedValue({ domains: ["example.com"] });
    expect(await checkInviteDomain("org1", "x@gmail.com")).toEqual({ ok: false, error: "email_domain_not_allowed" });
    expect(await checkInviteDomain("org1", "x@example.com")).toEqual({ ok: true });
    db.findUnique.mockResolvedValue(null);
    expect(await checkInviteDomain("org1", "x@gmail.com")).toEqual({ ok: true });
    db.findUnique.mockRejectedValue(new Error("down"));
    expect(await checkInviteDomain("org1", "x@example.com")).toEqual({ ok: false, error: "email_domain_policy_unavailable" });
  });

  it("refuses a list without the saver's own domain and writes nothing", async () => {
    const { saveEmailDomains } = await import("../emailDomainPolicyServer");
    db.findUnique.mockResolvedValue(null);
    expect(await saveEmailDomains({ organizationId: "org1", raw: "acme.com", actorUserId: "u1", actorEmail: "owner@example.com" })).toEqual({ ok: false, error: "own_domain_missing" });
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it("saves, audits what it replaced, and skips an unchanged list", async () => {
    const { saveEmailDomains } = await import("../emailDomainPolicyServer");
    db.findUnique.mockResolvedValue({ domains: [] });
    expect(await saveEmailDomains({ organizationId: "org1", raw: "example.com", actorUserId: "u1", actorEmail: "owner@example.com" })).toEqual({ ok: true, domains: ["example.com"], changed: true });
    expect(db.upsert).toHaveBeenCalledOnce();
    expect(audit.mock.calls[0][1]).toMatchObject({ kind: "workspace.email_domains_changed", detailJson: { before: [], after: ["example.com"] } });
    db.findUnique.mockResolvedValue({ domains: ["example.com"] });
    expect(await saveEmailDomains({ organizationId: "org1", raw: "example.com", actorUserId: "u1", actorEmail: "owner@example.com" })).toEqual({ ok: true, domains: ["example.com"], changed: false });
    expect(db.upsert).toHaveBeenCalledOnce();
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { ACCOUNT_KEPT, ACCOUNT_REFUSAL_TEXT, ACCOUNT_USER_TABLES, accountDeletionRefusal, accountKey, accountScheduledEmail, soleOwnedSharedWorkspaces, type AccountRequestFacts } from "../accountDeletion";
import { buildReceipt, deletionView, receiptEmail, scheduledFor } from "../workspaceDeletion";
import { deleteAccountRows } from "../workspaceDeletionServer";

const ok: AccountRequestFacts = { email: "Ana@Acme.test", confirm: " ana@acme.test ", open: false, soleOwnerOf: [], activeLegalHolds: 0, planStillBills: false };

describe("accountDeletionRefusal", () => {
  it("allows a clean request, email compared without case or spaces", () => {
    expect(accountDeletionRefusal(ok)).toBeNull();
  });
  it("refuses in a fixed order", () => {
    const all: AccountRequestFacts = { ...ok, confirm: "x", open: true, soleOwnerOf: ["org_b"], activeLegalHolds: 1, planStillBills: true };
    expect(accountDeletionRefusal(all)).toBe("confirm_mismatch");
    expect(accountDeletionRefusal({ ...all, confirm: ok.confirm })).toBe("already_scheduled");
    expect(accountDeletionRefusal({ ...all, confirm: ok.confirm, open: false })).toBe("sole_owner");
    expect(accountDeletionRefusal({ ...ok, activeLegalHolds: 2, planStillBills: true })).toBe("legal_hold_active");
    expect(accountDeletionRefusal({ ...ok, planStillBills: "unreadable" })).toBe("plan_unreadable");
    expect(accountDeletionRefusal({ ...ok, planStillBills: true })).toBe("cancel_plan_first");
  });
  it("has words for every refusal", () => {
    for (const k of ["confirm_mismatch", "already_scheduled", "sole_owner", "legal_hold_active", "plan_unreadable", "cancel_plan_first"] as const) expect(ACCOUNT_REFUSAL_TEXT[k].length).toBeGreaterThan(10);
  });
});

describe("soleOwnedSharedWorkspaces", () => {
  it("lists only shared workspaces left ownerless with other members, never the personal one", () => {
    const m = [
      { organizationId: "org_alone", userId: "u1", role: "owner" },
      { organizationId: "org_team", userId: "u1", role: "owner" },
      { organizationId: "org_team", userId: "u2", role: "member" },
      { organizationId: "org_coowned", userId: "u1", role: "owner" },
      { organizationId: "org_coowned", userId: "u3", role: "owner" },
      { organizationId: "org_admin", userId: "u1", role: "admin" },
      { organizationId: "org_admin", userId: "u2", role: "member" },
      { organizationId: "ws_personal", userId: "u1", role: "owner" },
      { organizationId: "ws_personal", userId: "u9", role: "member" },
      { organizationId: "org_a", userId: "u1", role: "owner" },
      { organizationId: "org_a", userId: "u4", role: "admin" },
    ];
    expect(soleOwnedSharedWorkspaces(m, "u1", "ws_personal")).toEqual(["org_a", "org_team"]);
  });
});

describe("deleteAccountRows", () => {
  it("removes the person's rows, then the account", async () => {
    const seen: string[] = [];
    const r = await deleteAccountRows("u1", async (t, id) => { seen.push(`${t}:${id}`); return t === "OrgMembership" ? 2 : 0; }, async () => 1);
    expect(seen).toEqual(ACCOUNT_USER_TABLES.map((t) => `${t}:u1`));
    expect(r.removed).toEqual({ [accountKey("OrgMembership")]: 2, [accountKey("User")]: 1 });
    expect(r.failed).toEqual({});
  });
  it("keeps the account while any other row failed, so the person can still sign in and ask again", async () => {
    let userRemoved = false;
    const r = await deleteAccountRows("u1", async (t) => { if (t === "AIInvocation") throw Object.assign(new Error("x"), { code: "P2003" }); return 1; }, async () => { userRemoved = true; return 1; });
    expect(userRemoved).toBe(false);
    expect(r.failed).toEqual({ "account:AIInvocation": "P2003", "account:User": "waiting_for_other_rows" });
  });
  it("names a failed account removal", async () => {
    const r = await deleteAccountRows("u1", async () => 0, async () => { throw new Error("boom"); });
    expect(r.failed).toEqual({ "account:User": "delete_failed" });
  });
});

describe("account receipt and view", () => {
  const now = new Date("2026-12-15T10:00:00Z");
  const base = { workspaceId: "ws_personal", workspaceName: null, requestedEmail: "ana@acme.test", requestedAt: new Date("2026-12-08T10:00:00Z"), scheduledFor: scheduledFor(new Date("2026-12-08T10:00:00Z")), startedAt: now, finishedAt: now };
  it("marks account deletions and lists what shared workspaces keep", () => {
    const r = buildReceipt({ ...base, status: "completed", removed: { A: 1, "account:User": 1 }, failed: {}, account: true });
    expect(r.account).toBe(true);
    for (const k of ACCOUNT_KEPT) expect(r.kept).toContain(k);
    expect(receiptEmail(r, "d", null).subject).toContain("your V19 account");
    expect(buildReceipt({ ...base, status: "completed", removed: {}, failed: {} }).account).toBe(false);
  });
  it("shows an account request in the view", () => {
    expect(deletionView({ status: "scheduled", scheduledFor: now, requestedEmail: "x", accountUserId: "u1" }).account).toBe(true);
  });
  it("emails a cancel link and the date", () => {
    const e = accountScheduledEmail({ email: "ana@acme.test", at: now, link: "https://visionxixlabs.com/control/settings?section=security#account-deletion" });
    expect(e.subject).toContain("2026-12-15");
    expect(e.text).toContain("#account-deletion");
  });
});

describe("account deletion wiring", () => {
  it("raises security alerts for scheduling and cancelling", () => {
    const s = readFileSync("lib/security/securityAlerts.ts", "utf8");
    expect(s).toContain('"account.deletion_scheduled"');
    expect(s).toContain('"account.deletion_cancelled"');
  });
  it("the route acts only on the caller's own account", () => {
    const s = readFileSync("app/api/control/account-deletion/route.ts", "utf8");
    expect(s).toContain("userId: String(c.userId)");
    expect(s).not.toMatch(/body\.userId|body\?\.userId/);
  });
});

/**
 * Every model that holds a person's rows by `userId` outside any workspace
 * must go with the account: listed in ACCOUNT_USER_TABLES, removed by the
 * database with the User row (onDelete: Cascade), or listed here with a reason.
 */

describe("account deletion covers every model keyed by a person", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map((m) => ({ name: m[1], body: m[2] }));
  const personal = models.filter((m) => /^\s+userId\s/m.test(m.body) && !/^\s+organizationId\s/m.test(m.body));
  const KEPT_ON_PURPOSE: Record<string, string> = {
    // Decisions on an Agent run belong to the run's workspace record and go when that run or workspace goes.
    AxiomApprovalRequest: "part of a run's record",
    AxiomApprovalVote: "part of a run's record",
  };

  it("finds them", () => { expect(personal.length).toBeGreaterThan(8); });
  it("each one is listed, cascades from the account, or is kept for a stated reason", () => {
    const missed = personal.filter((m) => !ACCOUNT_USER_TABLES.includes(m.name) && !/\bUser\??\s+@relation\([^)]*onDelete:\s*Cascade/.test(m.body) && !(m.name in KEPT_ON_PURPOSE)).map((m) => m.name);
    expect(missed).toEqual([]);
  });
  it("every listed table exists and has a userId", () => {
    const keyed = models.filter((m) => /^\s+userId\s/m.test(m.body)).map((m) => m.name);
    for (const t of ACCOUNT_USER_TABLES) expect(keyed, t).toContain(t);
  });
});

import { describe, expect, it } from "vitest";
import { evaluateChangeTicket, parseChangeTicketRule, ticketRuleTightens, validTicketKey } from "@/lib/releaseops/changeTickets";
import { assessRisk, canCancel, decideTicket, gateRecord, parseTicketKey, REVIEW_HOURS, ticketKey, ticketProgress, validateTicketInput, type TicketDeployFact } from "../ticketKernel";

const NOW = new Date("2026-12-07T10:00:00Z");
const H = 3_600_000;
const at = (h: number) => new Date(NOW.getTime() + h * H);
const base = { title: "Ship checkout fix", environmentId: "env_prod", windowStart: at(2).toISOString(), windowEnd: at(3).toISOString() };

describe("ticket keys", () => {
  it("round-trips V19-<n> and refuses anything else", () => {
    expect(ticketKey(12)).toBe("V19-12");
    expect(parseTicketKey("v19-12")).toBe(12);
    for (const bad of ["V19-0", "V19-", "CHG0012345", "OPS-12", "V19-12a"]) expect(parseTicketKey(bad)).toBeNull();
  });
});

describe("validateTicketInput", () => {
  it("accepts a minimal ticket and normalizes the commit", () => {
    const v = validateTicketInput({ ...base, commitSha: "ABCDEF1", repositoryFullName: "acme/web" }, NOW);
    expect(v.ok && v.value.commitSha).toBe("abcdef1");
  });
  it.each([
    [{ ...base, title: "  " }, "title_required"],
    [{ ...base, environmentId: "" }, "environment_required"],
    [{ ...base, windowEnd: base.windowStart }, "window_invalid"],
    [{ ...base, windowStart: at(-5).toISOString(), windowEnd: at(-1).toISOString() }, "window_in_past"],
    [{ ...base, windowEnd: at(80).toISOString() }, "window_too_long"],
    [{ ...base, windowStart: at(24 * 200).toISOString(), windowEnd: at(24 * 200 + 1).toISOString() }, "window_too_far"],
    [{ ...base, repositoryFullName: "not a repo" }, "repository_invalid"],
    [{ ...base, commitSha: "xyz" }, "commit_invalid"],
  ])("refuses %#", (input, error) => {
    expect(validateTicketInput(input as Record<string, unknown>, NOW)).toEqual({ ok: false, error });
  });
});

describe("assessRisk", () => {
  const quiet = { production: false, freeze: null, outsideWindows: false, overlapping: 0, recentDeploys: 10, recentFailures: 0, hasRollbackPlan: true, hasCommit: true };
  it("is low with nothing against it", () => {
    expect(assessRisk(quiet)).toEqual({ risk: "low", reasons: [], requiredApprovals: 1 });
  });
  it("explains every point and needs two approvers when high", () => {
    const r = assessRisk({ ...quiet, production: true, freeze: "Holiday freeze", outsideWindows: true, recentFailures: 3, hasRollbackPlan: false, hasCommit: false });
    expect(r.risk).toBe("high");
    expect(r.requiredApprovals).toBe(2);
    expect(r.reasons.join(" ")).toMatch(/production[^]*Holiday freeze[^]*outside[^]*3 of the last 10[^]*rollback plan[^]*No commit/);
  });
  it("doesn't judge failure rate on fewer than three deploys", () => {
    expect(assessRisk({ ...quiet, recentDeploys: 2, recentFailures: 2 }).reasons).toEqual([]);
  });
});

describe("decideTicket", () => {
  const t = { id: "t1", number: 1, state: "awaiting_approval", requestedBy: "alice", requiredApprovals: 2, approvals: [], windowStart: at(2), windowEnd: at(3) };
  it("never lets the requester decide their own ticket", () => {
    expect(decideTicket(t, { kind: "approve" }, { userId: "alice", canApprove: true }, NOW)).toEqual({ ok: false, error: "own_ticket" });
  });
  it("needs an approver of the environment", () => {
    expect(decideTicket(t, { kind: "approve" }, { userId: "bob", canApprove: false }, NOW)).toEqual({ ok: false, error: "not_an_approver" });
  });
  it("counts each approver once and approves at the required number", () => {
    const one = decideTicket(t, { kind: "approve" }, { userId: "bob", canApprove: true }, NOW);
    expect(one.ok && one.state).toBe("awaiting_approval");
    const again = decideTicket({ ...t, approvals: one.ok ? one.approvals : [] }, { kind: "approve" }, { userId: "bob", canApprove: true }, NOW);
    expect(again).toEqual({ ok: false, error: "already_approved_by_you" });
    const two = decideTicket({ ...t, approvals: one.ok ? one.approvals : [] }, { kind: "approve", note: "LGTM" }, { userId: "carol", canApprove: true }, NOW);
    expect(two.ok && two.state).toBe("approved");
  });
  it("needs a reason to reject, and refuses after the window", () => {
    expect(decideTicket(t, { kind: "reject" }, { userId: "bob", canApprove: true }, NOW)).toEqual({ ok: false, error: "reason_required" });
    expect(decideTicket(t, { kind: "reject", note: "Clashes with the payroll run" }, { userId: "bob", canApprove: true }, NOW)).toMatchObject({ ok: true, state: "rejected" });
    expect(decideTicket(t, { kind: "approve" }, { userId: "bob", canApprove: true }, at(4))).toEqual({ ok: false, error: "window_ended" });
  });
  it("lets the requester or an admin withdraw before closing", () => {
    expect(canCancel(t, { userId: "alice", isAdmin: false })).toBe(true);
    expect(canCancel(t, { userId: "bob", isAdmin: false })).toBe(false);
    expect(canCancel(t, { userId: "bob", isAdmin: true })).toBe(true);
    expect(canCancel({ ...t, state: "closed" }, { userId: "alice", isAdmin: true })).toBe(false);
  });
});

describe("ticketProgress closes the ticket from what happened", () => {
  const approved = { state: "approved", windowStart: at(-1), windowEnd: at(1) };
  const deploy = (over: Partial<TicketDeployFact> = {}): TicketDeployFact => ({ id: "d1", status: "completed", conclusion: "success", createdAt: at(-0.5), finishedAt: at(-0.4), incidents: [], ...over });
  it("is scheduled, then open, then not implemented if nothing deploys", () => {
    expect(ticketProgress({ ...approved, windowStart: at(1), windowEnd: at(2) }, [], NOW).phase).toBe("scheduled");
    expect(ticketProgress(approved, [], NOW).phase).toBe("window_open");
    const p = ticketProgress(approved, [], at(2));
    expect(p.phase === "closed" && p.closure.outcome).toBe("not_implemented");
  });
  it("is deploying while the run is going", () => {
    expect(ticketProgress(approved, [deploy({ status: "in_progress", conclusion: null, finishedAt: null })], NOW)).toEqual({ phase: "deploying", deploymentId: "d1" });
  });
  it("closes as failed at once when the deploy fails", () => {
    const p = ticketProgress(approved, [deploy({ conclusion: "failure" })], NOW);
    expect(p.phase === "closed" && p.closure.outcome).toBe("failed");
  });
  it("reviews a good deploy, then closes it successful or with issues", () => {
    expect(ticketProgress(approved, [deploy()], NOW).phase).toBe("in_review");
    const later = at(REVIEW_HOURS);
    const ok = ticketProgress(approved, [deploy()], later);
    expect(ok.phase === "closed" && ok.closure.outcome).toBe("successful");
    const bad = ticketProgress(approved, [deploy({ incidents: [{ id: "i1", severity: "high", reportedAt: at(2) }] })], later);
    expect(bad.phase === "closed" && bad.closure).toMatchObject({ outcome: "successful_with_issues", incidentIds: ["i1"] });
  });
  it("closes an unapproved ticket as not implemented when its window ends", () => {
    const p = ticketProgress({ state: "awaiting_approval", windowStart: at(-2), windowEnd: at(-1) }, [], NOW);
    expect(p.phase === "closed" && p.closure.outcome).toBe("not_implemented");
  });
});

describe("the deploy gate accepts V19 tickets", () => {
  const rule = parseChangeTicketRule({ provider: "v19" });
  const ticket = { number: 7, state: "approved", environmentSlug: "prod", commitSha: "abc1234", windowStart: at(-1), windowEnd: at(1), createdAt: at(-5), updatedAt: at(-2) };
  it("parses the rule and validates keys", () => {
    expect(rule).toEqual({ provider: "v19" });
    expect(validTicketKey("v19", "V19-7")).toBe(true);
    expect(validTicketKey("v19", "CHG0012345")).toBe(false);
    expect(ticketRuleTightens({ provider: "v19" }, { provider: "jira" })).toBe(false);
  });
  it("allows an approved ticket in its window, environment and commit", () => {
    expect(evaluateChangeTicket({ rule, ticketKey: "V19-7", latest: gateRecord(ticket), environmentSlug: "prod", commitSha: "ABC1234", now: NOW })).toEqual({ ok: true, ticketKey: "V19-7" });
  });
  it.each([
    [{ state: "awaiting_approval" }, "prod", "abc1234", NOW, "change_ticket_not_approved"],
    [{ state: "closed" }, "prod", "abc1234", NOW, "change_ticket_not_approved"],
    [{}, "staging", "abc1234", NOW, "change_ticket_wrong_environment"],
    [{}, "prod", "fff0000", NOW, "change_ticket_wrong_commit"],
    [{}, "prod", "abc1234", at(2), "change_ticket_outside_window"],
  ])("refuses %#", (patch, env, sha, now, error) => {
    const r = evaluateChangeTicket({ rule, ticketKey: "V19-7", latest: gateRecord({ ...ticket, ...patch }), environmentSlug: env, commitSha: sha, now });
    expect(r.ok ? null : r.error).toBe(error);
  });
});

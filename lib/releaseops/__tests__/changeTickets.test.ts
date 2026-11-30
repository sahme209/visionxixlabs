import { describe, expect, it } from "vitest";
import { evaluateChangeTicket, parseChangeTicketRule } from "../changeTickets";

const now = new Date("2026-12-01T23:00:00Z");
const approved = { provider: "servicenow", ticketKey: "CHG0012345", state: "approved", environmentSlug: "production", commitSha: "a".repeat(40), windowStart: new Date("2026-12-01T22:00:00Z"), windowEnd: new Date("2026-12-02T02:00:00Z"), createdAt: now };
const base = { rule: { provider: "servicenow" as const }, ticketKey: "CHG0012345", latest: approved, environmentSlug: "production", commitSha: "a".repeat(40), now };

describe("change-ticket gate", () => {
  it("passes an approved ticket for this environment, commit and window", () => {
    expect(evaluateChangeTicket(base)).toEqual({ ok: true, ticketKey: "CHG0012345" });
    expect(evaluateChangeTicket({ ...base, rule: null, ticketKey: null })).toEqual({ ok: true, ticketKey: null });
  });
  it.each([
    [{ ticketKey: null }, "change_ticket_required"],
    [{ ticketKey: "OPS-1" }, "change_ticket_invalid"],
    [{ latest: null }, "change_ticket_not_recorded"],
    [{ latest: { ...approved, state: "rejected" } }, "change_ticket_not_approved"],
    [{ latest: { ...approved, state: "closed" } }, "change_ticket_not_approved"],
    [{ environmentSlug: "staging" }, "change_ticket_wrong_environment"],
    [{ commitSha: "b".repeat(40) }, "change_ticket_wrong_commit"],
    [{ now: new Date("2026-12-02T02:00:00Z") }, "change_ticket_outside_window"],
    [{ rule: "unreadable" as const }, "change_ticket_rule_unreadable"],
  ])("refuses %o with %s", (patch, error) => {
    expect(evaluateChangeTicket({ ...base, ...(patch as object) })).toMatchObject({ ok: false, error });
  });
  it("honours a Jira project prefix", () => {
    const rule = parseChangeTicketRule({ provider: "jira", keyPattern: "CHG" });
    const jira = { ...approved, provider: "jira", ticketKey: "CHG-42" };
    expect(evaluateChangeTicket({ ...base, rule, ticketKey: "CHG-42", latest: jira })).toMatchObject({ ok: true });
    expect(evaluateChangeTicket({ ...base, rule, ticketKey: "OPS-42", latest: { ...jira, ticketKey: "OPS-42" } })).toMatchObject({ ok: false, error: "change_ticket_invalid" });
    expect(parseChangeTicketRule({ provider: "jira", keyPattern: "ops; drop" })).toBe("unreadable");
  });
});

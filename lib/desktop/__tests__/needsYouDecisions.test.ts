import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ deploy: vi.fn(), decisions: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: {
  config: { apiBase: "https://workspace.example.test", sessionToken: "t" },
  listDeployApprovalsToDecide: m.deploy, getOtherDecisions: m.decisions,
} }));
vi.mock("../../../desktop/src/lib/ticketDirectoryClient", () => ({ readTicketDirectory: vi.fn().mockRejectedValue(new Error("off")) }));
vi.mock("../../../desktop/src/lib/notifications", () => ({ notifyResult: vi.fn() }));

import { approvalTitle, askedBy, readNeedsYou } from "../../../desktop/src/lib/needsYouCounts";
import { needsYouBadges } from "../../../desktop/src/lib/needsYouBadges";
import { alertIntent, alertsFor } from "../../../desktop/src/lib/needsYouAlerts";
import type { VerifiedDesktopIdentity } from "../../../desktop/src/lib/desktopClient";

const identity = { kind: "desktop_session", userId: "u1", organizationId: "ws", role: "admin", capabilities: ["workspace:read"] } as unknown as VerifiedDesktopIdentity;
const item = (id: string, queue: string, since: string) => ({ id: `${queue}:${id}`, queue, title: `Decide ${id}`, since, facts: [] });

beforeEach(() => {
  m.deploy.mockResolvedValue({ ok: true, data: { requests: [{ id: "a1", repositoryFullName: "change:secret:0123456789abcdef", status: "pending" }] } });
  m.decisions.mockResolvedValue({ ok: true, data: {
    access: [item("pa1", "access", "2030-01-02T10:00:00Z")],
    changeTickets: [item("t1", "change_ticket", "2030-01-02T09:00:00Z")],
    batch: null,
  } });
});

it("names secret, flag and settings approvals for what they are", async () => {
  expect(approvalTitle("change:secret:0123456789abcdef")).toBe("Approve a secret change");
  expect(approvalTitle("acme/app")).toBe("Approve a deploy of acme/app");
  const counts = await readNeedsYou(identity, new AbortController().signal);
  expect(counts.items.find(i => i.kind === "approval")?.title).toBe("Approve a secret change");
});

it("adds the decisions other services wait on, and opens each where it is decided", async () => {
  const counts = await readNeedsYou(identity, new AbortController().signal);
  expect(counts.decisions).toBe(2);
  const decisions = counts.items.filter(i => i.kind === "decision");
  expect(decisions.map(i => i.id)).toEqual(["change_ticket:t1", "access:pa1"]);
  expect(alertIntent(decisions[0])).toEqual({ view: "deployment-requests", filter: "change_requests" });
  expect(alertIntent(decisions[1])).toEqual({ view: "settings", filter: "access" });
  expect(alertIntent({ id: "batch:b1", kind: "decision", queue: "batch", title: "x" })).toEqual({ view: "airflow-automation", filter: "v19_batch" });
  expect(needsYouBadges("deployment-requests", counts).map(b => b.key)).toContain("change_tickets");
  expect(needsYouBadges("settings", counts).map(b => b.label)).toEqual(["1 privileged access request waiting on you"]);
  expect(needsYouBadges("airflow-automation", counts)).toEqual([]);
  expect(alertsFor(decisions)[0].title).toBe("2 decisions waiting on you");
});

it("leaves the count unknown when the decisions could not be read", async () => {
  m.decisions.mockResolvedValue({ ok: false, error: "x" });
  const counts = await readNeedsYou(identity, new AbortController().signal);
  expect(counts.decisions).toBeUndefined();
  expect(counts.items.some(i => i.kind === "decision")).toBe(false);
});

describe("approval titles say what is being approved", () => {
  it("names the pull request for merge approvals, never a deploy of github:owner/name", () => {
    expect(approvalTitle("github:sahme209/visionxixlabs", "merge", "Merge sahme209/visionxixlabs#1655 into main: Fix tickets")).toBe("Approve merging sahme209/visionxixlabs#1655 into main");
    expect(approvalTitle("github:acme/app", "merge", "", { number: 7, targetBranch: "release" })).toBe("Approve merging acme/app#7 into release");
    expect(approvalTitle("github:acme/app", "merge", "something else")).toBe("Approve a merge in acme/app");
    expect(approvalTitle("github:acme/app", "deploy")).toBe("Approve a deploy of acme/app");
    expect(approvalTitle("acme/app", "bypass")).toBe("Agree to an emergency deploy of acme/app");
  });
  it("says who asked in words and never shows a raw id", () => {
    expect(askedBy({ requester: "Dana", requestedBy: "clx123" })).toBe("Dana");
    expect(askedBy({ requestedBy: "github:sahme209" })).toBe("sahme209 on GitHub");
    expect(askedBy({ requestedBy: "clx123" })).toBeUndefined();
  });
});

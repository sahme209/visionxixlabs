/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/reach/reachSeen", () => ({ reachSeenFor: () => undefined }));
import { DeployApprovalQueue, type QueueItem } from "../DeployApprovalQueue";

const item = (over: Partial<QueueItem> = {}): QueueItem => ({ id: "m1", kind: "merge", title: "Fix the login page", number: 41, repository: "acme/web", targetBranch: "main", environment: "Production", commitSha: "a".repeat(40), requester: "dana on GitHub", automatic: true, waited: "12 min ago", approvals: 0, required: 1, expires: "2026-12-14 10:00 UTC", approving: "Lets #41 merge into main at commit aaaaaaa, which feeds Production. It doesn't deploy anything.", wroteIt: false, isRequester: false, decidedBy: null, reviewHref: "/control/pulls/acme/web/41", githubUrl: "https://github.com/acme/web/pull/41", ...over });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("cockpit approvals queue", () => {
  it("says what each request is and approves with a reason after confirming", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { status: "approved", approvals: 1, requiredApprovals: 1 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(DeployApprovalQueue, { items: [item(), item({ id: "d1", kind: "deploy", title: "Ship the fix", number: null, targetBranch: null, reviewHref: null, githubUrl: null, automatic: false, requester: "Dana" })] }));
    const prs = screen.getByRole("region", { name: "Pull requests to merge" });
    expect(within(prs).getByText("#41")).toBeTruthy();
    expect(within(prs).getByRole("link", { name: /Review/ }).getAttribute("href")).toBe("/control/pulls/acme/web/41");
    fireEvent.click(within(prs).getByRole("button", { name: "Approve…" }));
    expect(within(prs).getByText(/It doesn't deploy anything/)).toBeTruthy();
    fireEvent.click(within(prs).getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText("Add a short reason first. It's recorded with your name.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(prs).getByRole("button", { name: "Checks are green" }));
    fireEvent.click(within(prs).getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText(/Approved\. The merge check updates/)).toBeTruthy();
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ decision: "approve", note: "Checks are green" });
  });

  it("offers no Approve on a pull request you wrote, and explains the two-person rule", () => {
    render(createElement(DeployApprovalQueue, { items: [item({ wroteIt: true })] }));
    expect(screen.getByText(/your approval can't count/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull();
    expect(screen.getByText("Needs someone else")).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { PreviewWindowPanel } from "../PreviewWindowPanel";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
let n = 0;
const visit = (over: Record<string, unknown> = {}) => ({
  id: `v${++n}`, host: "staging.acme.com", actor: "person", byName: "Dana", byYou: false, approvalId: null, pullRequestNumber: null,
  gatewayRequestId: null, repositoryFullName: "acme/web", commitSha: "a".repeat(40), liveCommitSha: "a".repeat(40), match: "same", buildChanged: false,
  startedAt: minutesAgo(6), seconds: 60, pages: [{ path: "/", at: minutesAgo(6) }], refusedCount: 0, probe: null, screenshots: [], ...over,
});
const board = (visits: unknown[]) => ({ ok: true, data: { policy: { enabled: true, addedHosts: [], screenshots: false }, targets: [], visits, canManage: true } });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("cockpit preview window: what has been seen running", () => {
  it("says each change people looked at as one line, newest first, with every look one press away", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(board([
      visit({ pullRequestNumber: 7, byName: "Lee", startedAt: minutesAgo(3) }),
      visit({ approvalId: "ap1", startedAt: minutesAgo(90) }),
      visit({ approvalId: "ap1", byYou: true, startedAt: minutesAgo(30) }),
    ]))));
    render(createElement(PreviewWindowPanel, { organizationId: "org1" }));
    const list = await screen.findByRole("list", { name: "Changes seen running" });
    const rows = within(list).getAllByRole("group");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Pull request #7 in acme/web");
    expect(rows[0]!.textContent).toMatch(/Seen running by Lee, \d+ min ago, serving this commit\./);
    expect(rows[1]!.textContent).toContain("Approval for acme/web @aaaaaaa");
    expect(rows[1]!.textContent).toContain("Seen running by Dana and you");
    expect(within(rows[1]!).getByText("Show all 2 looks")).toBeTruthy();
    expect(within(rows[1]!).getByRole("list", { name: "Looks on Approval for acme/web @aaaaaaa" }).querySelectorAll(":scope > li")).toHaveLength(2);
  });

  it("keeps a build V19 cannot know grey, and says nothing is recorded when nothing is", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(board([visit({ approvalId: "ap2", match: "unknown" })]))));
    render(createElement(PreviewWindowPanel, { organizationId: "org1" }));
    const list = await screen.findByRole("list", { name: "Changes seen running" });
    const state = list.querySelector("[data-look-state]");
    expect(state?.getAttribute("data-look-state")).toBe("unsure");
    expect(state?.textContent).toContain("V19 cannot say the address was serving this commit");
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => json(board([]))));
    render(createElement(PreviewWindowPanel, { organizationId: "org1" }));
    expect(await screen.findByText(/No visit is recorded yet/)).toBeTruthy();
  });
});

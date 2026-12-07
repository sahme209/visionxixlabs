// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SupportOverviewView, SupportTranscript } from "../SupportOverview";
import { readConversation, supportOverview } from "@/lib/founder/supportOverview";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const at = "2026-12-01T10:00:00.000Z";
const lead = (id: string, support: Record<string, unknown>) => ({ id, name: id === "x" ? "Dana" : null, email: `${id}@acme.test`, source: "support_email", createdAt: at, updatedAt: at, fullPayload: { support } });
const legal = lead("x", { status: "escalated", intent: "legal", escalation: "legal", lastActions: ["Passed to the founder."], aiReworded: 1, messages: [{ role: "customer", text: "I have a legal question.", at, intent: "legal" }, { role: "v19_support", text: "I passed this to the founder.", at }] });
const solved = lead("y", { status: "resolved", intent: "pricing" });

describe("SupportOverviewView", () => {
  it("shows counts, what waits on the founder and links to transcripts", () => {
    render(createElement(SupportOverviewView, { overview: supportOverview([legal, solved], {}) }));
    expect(screen.getByRole("heading", { name: "V19 Support" })).toBeTruthy();
    const waiting = screen.getByRole("region", { name: "Waiting on you" });
    expect(within(waiting).getByRole("link", { name: "Dana" }).getAttribute("href")).toBe("/founder/support/x");
    expect(within(waiting).getByText(/Legal matter/)).toBeTruthy();
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Run the business" }).getAttribute("href")).toBe("/founder/operations#contact-requests-heading");
  });

  it("leads with what needs the founder and lets them reply or mark it answered on the row, with undo", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ ok: true, data: { version: calls.length + 3, state: { answered: {} } } }), { status: 200 });
    }));
    const o = { ...supportOverview([legal, solved], {}), answeredVersion: 3 };
    render(createElement(SupportOverviewView, { overview: o, now: new Date("2026-12-02T12:00:00.000Z") }));
    const right = screen.getByRole("region", { name: "Right now" });
    expect(within(right).getByText("1 conversation is waiting on you")).toBeTruthy();
    expect(within(right).getByText(/waited 26 hours, over a day/)).toBeTruthy();
    expect(within(right).getByText(/I have a legal question\./)).toBeTruthy();
    expect(within(right).getByRole("link", { name: "Reply by email" }).getAttribute("href")).toBe("mailto:x@acme.test?subject=Re%3A%20your%20V19%20question%20(Legal)");
    fireEvent.click(within(right).getByRole("button", { name: "Mark answered" }));
    await waitFor(() => expect(within(right).getByText("Marked answered just now.")).toBeTruthy());
    expect(within(right).getByRole("status").textContent).toContain("All caught up");
    fireEvent.click(within(right).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(within(right).getByRole("button", { name: "Mark answered" })).toBeTruthy());
    expect(calls).toEqual([{ leadId: "x", answered: true, expectedVersion: 3 }, { leadId: "x", answered: false, expectedVersion: 4 }]);
  });

  it("says plainly when a save fails and changes nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 409 })));
    render(createElement(SupportOverviewView, { overview: supportOverview([legal], {}) }));
    fireEvent.click(screen.getByRole("button", { name: "Mark answered" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("another tab"));
    expect(screen.getByRole("button", { name: "Mark answered" })).toBeTruthy();
  });

  it("is calm when nothing needs the founder", () => {
    render(createElement(SupportOverviewView, { overview: supportOverview([solved], {}) }));
    expect(screen.getByText("Nothing needs you")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark answered" })).toBeNull();
  });

  it("says when nothing could be read instead of showing zeros", () => {
    render(createElement(SupportOverviewView, { overview: null }));
    expect(screen.getByRole("status").textContent).toContain("could not be read");
    expect(screen.queryByText("Conversations")).toBeNull();
  });
});

describe("SupportTranscript", () => {
  it("says when no account uses the email", () => {
    render(createElement(SupportTranscript, { conversation: readConversation(solved) }));
    expect(screen.getByText("No V19 account with this email.")).toBeTruthy();
  });

  it("shows the conversation word for word with who said what", () => {
    render(createElement(SupportTranscript, { conversation: readConversation(legal), workspaces: ["org_acme_abc123"] }));
    expect(screen.getByRole("link", { name: "Workspace …abc123" }).getAttribute("href")).toBe("/founder/workspaces/org_acme_abc123");
    expect(screen.getByRole("heading", { level: 1, name: "Dana" })).toBeTruthy();
    expect(screen.getByText("I have a legal question.")).toBeTruthy();
    expect(screen.getByText(/^V19 Support \(AI\)/)).toBeTruthy();
    expect(screen.getByText("Not marked answered yet.")).toBeTruthy();
    expect(screen.getByText("Passed to the founder.")).toBeTruthy();
    expect(screen.getByText(/reworded 1 of these replies/)).toBeTruthy();
  });
});

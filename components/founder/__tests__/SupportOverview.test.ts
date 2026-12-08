// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { SupportOverviewView, SupportTranscript } from "../SupportOverview";
import { readConversation, supportOverview } from "@/lib/founder/supportOverview";
afterEach(cleanup);

const at = "2026-12-01T10:00:00.000Z";
const lead = (id: string, support: Record<string, unknown>) => ({ id, name: id === "x" ? "Dana" : null, email: `${id}@acme.test`, source: "support_email", createdAt: at, updatedAt: at, fullPayload: { support } });
const legal = lead("x", { status: "escalated", intent: "legal", escalation: "legal", lastActions: ["Passed to the founder."], aiReworded: 1, messages: [{ role: "customer", text: "I have a legal question.", at, intent: "legal" }, { role: "v19_support", text: "I passed this to the founder.", at }] });
const solved = lead("y", { status: "resolved", intent: "pricing" });

describe("SupportOverviewView", () => {
  it("shows counts, what waits on the founder and links to transcripts", () => {
    render(createElement(SupportOverviewView, { overview: supportOverview([legal, solved], {}) }));
    expect(screen.getByRole("heading", { name: "V19 Support" })).toBeTruthy();
    const waiting = screen.getByRole("region", { name: "1 customer waiting on you" });
    expect(within(waiting).getByText("Dana")).toBeTruthy();
    expect(within(waiting).getByRole("link", { name: "Read the whole conversation" }).getAttribute("href")).toBe("/founder/support/x");
    expect(within(waiting).getByText(/Legal matter/)).toBeTruthy();
    expect(within(waiting).getByRole("button", { name: "Let V19 AI draft the reply" })).toBeTruthy();
    expect(within(waiting).getByRole("link", { name: "Reply from my email" }).getAttribute("href")).toContain("mailto:x%40acme.test");
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Run the business" }).getAttribute("href")).toBe("/founder/operations#contact-requests-heading");
  });

  it("opens with one sentence on what needs the founder, above the cards to answer", () => {
    render(createElement(SupportOverviewView, { overview: supportOverview([legal, solved], {}), now: "2026-12-02T12:00:00.000Z" }));
    const right = screen.getByRole("region", { name: "Right now" });
    expect(within(right).getByText("1 conversation is waiting on you")).toBeTruthy();
    expect(within(right).getByText(/waited 26 hours, over a day/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Where conversations ended up" })).getByText("Answered by V19 Support")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Topics" })).toBeTruthy();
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
    expect(screen.getByRole("button", { name: "Let V19 AI draft the reply" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Read the whole conversation" })).toBeNull();
    expect(screen.getByText("Passed to the founder.")).toBeTruthy();
    expect(screen.getByText(/reworded 1 of these replies/)).toBeTruthy();
  });
});

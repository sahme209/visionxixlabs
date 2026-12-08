// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SupportInbox } from "../SupportInbox";
import { BTN_PRIMARY, BTN_SECONDARY } from "../buttons";
import { supportInbox } from "@/lib/founder/supportInbox";
import { readConversation } from "@/lib/founder/supportOverview";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const now = new Date("2026-12-07T12:00:00Z");
const conv = (id: string, name: string, lastAt: string) => readConversation({ id, name, email: `${id}@acme.test`, source: "support_email", createdAt: lastAt, updatedAt: lastAt, fullPayload: { support: { status: "escalated", intent: "refund_request", escalation: "refund_outside_policy", messages: [{ role: "customer", text: "Please refund me.", at: lastAt }] } } })!;
const items = () => supportInbox([conv("a", "Dana", "2026-12-05T10:00:00Z"), conv("b", "Lee", "2026-12-07T10:00:00Z")], now);

describe("SupportInbox", () => {
  it("puts the oldest wait first with the reply as the prominent action", () => {
    render(createElement(SupportInbox, { items: items(), version: 2 }));
    expect(screen.getByRole("heading", { name: "2 customers waiting on you" })).toBeTruthy();
    expect(screen.getByText(/1 waiting over a day/)).toBeTruthy();
    const drafts = screen.getAllByRole("button", { name: "Let V19 AI draft the reply" });
    expect(drafts[0].className).toBe(BTN_PRIMARY);
    expect(drafts[1].className).toBe(BTN_SECONDARY);
    const replies = screen.getAllByRole("link", { name: "Reply from my email" });
    expect(replies[0].getAttribute("href")).toContain("mailto:a%40acme.test");
    expect(replies[0].className).toBe(BTN_SECONDARY);
    expect(screen.getAllByText("“Please refund me.”").length).toBe(2);
    expect(screen.getAllByRole("link", { name: "Read the whole conversation" })[0].getAttribute("href")).toBe("/founder/support/a");
  });

  it("takes a card away at once when marked answered, and Undo brings it back", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { version: 3, state: { answered: {} } } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { version: 4, state: { answered: {} } } })));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(SupportInbox, { items: items(), version: 2 }));
    fireEvent.click(screen.getAllByRole("button", { name: "Mark answered" })[0]);
    await waitFor(() => expect(screen.getByRole("heading", { name: "1 customer waiting on you" })).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ leadId: "a", answered: true, expectedVersion: 2 });
    expect(screen.getByRole("status").textContent).toContain("Marked Dana answered.");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "2 customers waiting on you" })).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ leadId: "a", answered: false, expectedVersion: 3 });
    expect(screen.getAllByRole("link", { name: "Reply from my email" })[0].getAttribute("href")).toContain("a%40acme.test");
  });

  it("shows V19 AI's draft to edit, sends it from V19 Support and takes the card away", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { body: "Thanks for writing. A person will look at the refund." } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { marked: true, version: 3 } })));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(SupportInbox, { items: items(), version: 2 }));
    fireEvent.click(screen.getAllByRole("button", { name: "Let V19 AI draft the reply" })[0]);
    const box = await screen.findByRole("textbox", { name: /Reply V19 AI drafted/ }) as HTMLTextAreaElement;
    expect(box.value).toBe("Thanks for writing. A person will look at the refund.");
    expect(screen.getByText(/Goes to a@acme.test from V19 Support with “Hi Dana,”/)).toBeTruthy();
    fireEvent.change(box, { target: { value: "Thanks for writing. I will look at the refund myself." } });
    fireEvent.click(screen.getByRole("button", { name: "Send from V19 Support" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "1 customer waiting on you" })).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: "draft", leadId: "a" });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ action: "send", leadId: "a", body: "Thanks for writing. I will look at the refund myself.", edited: true, expectedVersion: 2 });
    expect(screen.getByRole("status").textContent).toBe("Sent to Dana from V19 Support and marked answered.");
  });

  it("falls back to your own email when V19 AI can't draft, and keeps a refused send unsent and editable", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "v19_ai_unavailable" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { body: "Thanks for writing to us." } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "reply_refused", reason: "forbidden_claim" }), { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(SupportInbox, { items: items(), version: 2 }));
    fireEvent.click(screen.getAllByRole("button", { name: "Let V19 AI draft the reply" })[0]);
    await waitFor(() => expect(screen.getByText(/V19 AI isn't reachable right now/)).toBeTruthy());
    expect(screen.getAllByRole("link", { name: "Reply from my email" })[0].className).toBe(BTN_PRIMARY);
    fireEvent.click(screen.getAllByRole("button", { name: "Let V19 AI draft the reply" })[0]);
    await screen.findByRole("textbox");
    fireEvent.click(screen.getByRole("button", { name: "Send from V19 Support" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Nothing was sent"));
    expect(screen.getByRole("heading", { name: "2 customers waiting on you" })).toBeTruthy();
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("keeps the card and says why when another tab changed the list", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false }), { status: 409 })));
    render(createElement(SupportInbox, { items: items(), version: 0 }));
    fireEvent.click(screen.getAllByRole("button", { name: "Mark answered" })[0]);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("changed in another tab"));
    expect(screen.getByRole("heading", { name: "2 customers waiting on you" })).toBeTruthy();
  });

  it("hides marking when the saved list could not be read, and says when nothing waits", () => {
    const { unmount } = render(createElement(SupportInbox, { items: items(), version: null }));
    expect(screen.queryByRole("button", { name: "Mark answered" })).toBeNull();
    expect(screen.getByText(/Marking answered is unavailable/)).toBeTruthy();
    unmount();
    render(createElement(SupportInbox, { items: [], version: 1 }));
    expect(screen.getByRole("heading", { name: "Nothing is waiting on you" })).toBeTruthy();
  });
});

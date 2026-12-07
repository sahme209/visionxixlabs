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
    const replies = screen.getAllByRole("link", { name: "Reply by email" });
    expect(replies[0].getAttribute("href")).toContain("mailto:a%40acme.test");
    expect(replies[0].className).toBe(BTN_PRIMARY);
    expect(replies[1].className).toBe(BTN_SECONDARY);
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
    expect(screen.getAllByRole("link", { name: "Reply by email" })[0].getAttribute("href")).toContain("a%40acme.test");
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

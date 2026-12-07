/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuditorRoomPanel } from "../AuditorRoomPanel";

type Call = [string, RequestInit | undefined];
const json = (body: unknown) => Promise.resolve({ json: () => Promise.resolve(body) } as Response);
const room = { id: "room1abcdefghij", framework: "sox", from: "2026-01-01", to: "2026-12-31", auditorLabel: "Acme Audit", state: "open", expiresAt: "2027-03-01T00:00:00Z", viewCount: 0, lastViewedAt: null, closingDigest: null, link: "https://x/auditor/t", refundUntil: "2027-03-31T00:00:00Z" };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Auditor room panel", () => {
  it("previews the room free before paying and states the never-opened refund", async () => {
    const fetchMock = vi.fn((url: string) => url.includes("/preview")
      ? json({ ok: true, population: 42, byKind: { deployment: 40, governed_change: 1, agent_action: 1 }, withExceptions: 2, rows: [{ ref: "deployment:1", date: "2026-03-04", what: "acme/api at abc", environment: "production", approvedBy: "Dana", outcome: "succeeded", exceptions: [] }] })
      : json({ ok: true, live: true, rooms: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(AuditorRoomPanel, { live: true }));
    await screen.findByText(/full \$299 back/);
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview it free" }));
    await screen.findByText("Your auditor could sample 42 production changes from this period.");
    expect(screen.getByText("acme/api at abc")).toBeTruthy();
    const previewCall = (fetchMock.mock.calls as unknown as Call[]).find(([url]) => url.includes("/preview"))!;
    expect(previewCall[0]).toContain("framework=sox&from=2026-01-01&to=2026-12-31");
    expect(previewCall[1]?.method).toBeUndefined();
  });

  it("refunds an unopened room only after a confirming second click", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => url.endsWith("/refund") && init?.method === "POST"
      ? json({ ok: true, amountCents: 29_900 })
      : json({ ok: true, live: true, rooms: [room] }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(AuditorRoomPanel, { live: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Get $299 back" }));
    expect((fetchMock.mock.calls as unknown as Call[]).some(([url]) => url.endsWith("/refund"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Refund and close the room" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Refunded $299 to the card you paid with"));
  });
});

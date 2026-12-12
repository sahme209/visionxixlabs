/** The desktop card for the Agent's slot offer: it books only on the person's press. */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";

const book = vi.fn();
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { bookDeploySlot: (...a: unknown[]) => book(...a) } }));
import { DeploySlotOfferCard, latestSlotOffer } from "../../../desktop/src/components/DeploySlotOfferCard";

const NOW = new Date("2026-12-14T10:00:00Z");
const offer = { kind: "deploy_slot_offer" as const, environmentId: "env_prod", environment: "Production", title: "ledger v9", repositoryFullName: "acme/ledger", startsAt: "2026-12-14T16:00:00.000Z", endsAt: "2026-12-14T16:45:00.000Z", verdict: "warn" as const, warnings: ["Overlaps Sam Ortiz (other, 16:00 to 16:30)."], slotRequired: true, message: "" };

beforeEach(() => { book.mockReset(); });
afterEach(() => cleanup());

describe("DeploySlotOfferCard", () => {
  it("books nothing until Book it is pressed, then books exactly what was offered", async () => {
    book.mockResolvedValue({ ok: true, data: { slot: {}, verdict: "warn" } });
    render(createElement(DeploySlotOfferCard, { actionId: "a1", offer, now: NOW }));
    expect(book).not.toHaveBeenCalled();
    expect(screen.getByText(/Overlaps Sam Ortiz/)).toBeTruthy();
    expect(screen.getByText(/takes deploys only in a booked slot/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Book it" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Booked"));
    expect(book).toHaveBeenCalledWith({ environmentId: "env_prod", title: "ledger v9", startsAt: offer.startsAt, endsAt: offer.endsAt, repositoryFullName: "acme/ledger" });
  });
  it("says why when the calendar refuses on the press", async () => {
    book.mockResolvedValue({ ok: false, error: "slot_overlaps" });
    render(createElement(DeploySlotOfferCard, { actionId: "a1", offer, now: NOW }));
    fireEvent.click(screen.getByRole("button", { name: "Book it" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Book it" })).toBeTruthy();
  });
  it("can't book a time that has passed, and Not now books nothing", () => {
    render(createElement(DeploySlotOfferCard, { actionId: "a1", offer, now: new Date("2026-12-14T17:00:00Z") }));
    expect((screen.getByRole("button", { name: "Book it" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Book it" })).toBeNull();
    expect(book).not.toHaveBeenCalled();
  });
});

describe("latestSlotOffer", () => {
  it("takes the newest executed offer and skips refusals and other tools", () => {
    const actions = [
      { id: "a1", toolName: "offer_deploy_slot", status: "executed", resultJson: offer },
      { id: "a2", toolName: "offer_deploy_slot", status: "executed", resultJson: { kind: "deploy_slot_refused" } },
      { id: "a3", toolName: "update_plan", status: "executed", resultJson: offer },
      { id: "a4", toolName: "offer_deploy_slot", status: "failed", resultJson: offer },
    ];
    expect(latestSlotOffer(actions)?.actionId).toBe("a1");
    expect(latestSlotOffer([])).toBeNull();
  });
});

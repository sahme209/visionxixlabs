/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { V19ChangeTickets } from "@/components/cockpit/changeTickets/V19ChangeTickets";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const standard = (over: Record<string, unknown>) => ({
  id: "sc1", name: "Rotate TLS certificate", description: null, environmentId: "env_prod", environmentName: "Production", repositoryFullName: "acme/edge",
  maxMinutes: 60, rollbackPlan: null, state: "proposed", proposedBy: "Ann", approvedBy: null, canApprove: true, canRetire: true, ...over,
});
const listing = (isAdmin: boolean, standardChanges: unknown[]) => ({ ok: true, data: {
  now: new Date().toISOString(), me: "me", needsYou: 0, isAdmin, standardChanges, tickets: [],
  environments: [{ id: "env_prod", name: "Production", slug: "prod", production: true, requiresV19Ticket: true }],
} });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

it("lets a second owner or admin approve a proposed standard change, and says what it does", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(json(listing(true, [standard({})])))
    .mockResolvedValueOnce(json({ ok: true, data: { state: "active" } }))
    .mockResolvedValue(json(listing(true, [standard({ state: "active", approvedBy: "Me", canApprove: false })])));
  vi.stubGlobal("fetch", fetcher);
  render(createElement(V19ChangeTickets, {}));
  const list = await screen.findByRole("list", { name: "Standard changes" });
  expect(screen.getByText("1 waiting for you")).toBeTruthy();
  expect(list.textContent).toContain("Proposed by Ann, waiting for a second owner or admin");
  fireEvent.click(within(list).getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Approved \"Rotate TLS certificate\". Tickets that fit it are now approved when raised."));
  const [, init] = fetcher.mock.calls[1] as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toEqual({ action: "standard_approve", id: "sc1" });
  await waitFor(() => expect(screen.getByRole("list", { name: "Standard changes" }).textContent).toContain("In use. Proposed by Ann, approved by Me"));
});

it("hides standard change setup from members", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(listing(false, [standard({ state: "active", canApprove: false, canRetire: false })]))));
  render(createElement(V19ChangeTickets, {}));
  await screen.findByText(/No change tickets yet/);
  expect(screen.queryByRole("heading", { name: /Standard changes/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "New change ticket" }));
  expect((screen.getByRole("radio", { name: "Standard" }) as HTMLButtonElement).disabled).toBe(false);
});

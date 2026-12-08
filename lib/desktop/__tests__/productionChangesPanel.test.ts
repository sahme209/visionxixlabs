/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const m = vi.hoisted(() => ({ get: vi.fn(), ack: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: m.open }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { getProductionChanges: m.get, acknowledgeProductionChange: m.ack, serverOrigin: () => "https://v19.acme.example" } }));

import { ProductionChangesPanel } from "../../../desktop/src/components/ProductionChangesPanel";

const observed = (over: Record<string, unknown> = {}) => ({ id: "oc1", provider: "aws_cloudtrail", environment: "Production", actor: "alice", action: "PutRolePolicy", resource: "role/app", occurredAt: "2026-12-05T09:00:00Z", explained: false, explainedBy: null, reason: "No V19 deploy or governed change explains it.", acknowledgedNote: null, acknowledgedAt: null, ...over });
const data = (over: Record<string, unknown> = {}) => ({ ok: true, data: {
  canAcknowledge: true,
  counts: { unexplained30d: 1, observed30d: 2, halted30d: 0, blocked30d: 0, watchedEnvironments: 1 },
  watches: [{ environmentId: "e1", environment: "Production", accounts: ["aws-123456789012"], lastSeenAt: "2026-12-05T09:00:00Z", state: "receiving" }],
  changes: [], observed: [observed(), observed({ id: "oc2", explained: true, explainedBy: "deploy d1", reason: "Matched V19 deploy d1." })],
  ...over,
} });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it("lists only unexplained, unreviewed changes under To review and reports how many there are", async () => {
  m.get.mockResolvedValue(data());
  const onReviewCount = vi.fn();
  render(createElement(ProductionChangesPanel, { active: true, onReviewCount }));
  const list = await screen.findByRole("list", { name: "Unexplained changes to review" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(list.textContent).toContain("alice → PutRolePolicy → role/app");
  expect(onReviewCount).toHaveBeenLastCalledWith(1);
});

it("records an admin's review with the note, then rereads the list", async () => {
  m.get.mockResolvedValueOnce(data()).mockResolvedValue(data({ observed: [observed({ acknowledgedAt: "2026-12-05T10:00:00Z", acknowledgedNote: "Approved hotfix INC-412" })] }));
  m.ack.mockResolvedValue({ ok: true, data: {} });
  render(createElement(ProductionChangesPanel, { active: true }));
  const input = await screen.findByRole("textbox", { name: /What you found about PutRolePolicy/ });
  const button = screen.getByRole("button", { name: "Mark reviewed" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input, { target: { value: "Approved hotfix INC-412" } });
  fireEvent.click(button);
  await waitFor(() => expect(m.ack).toHaveBeenCalledWith("oc1", "Approved hotfix INC-412"));
  await screen.findByText(/Review recorded in the audit log/);
  await screen.findByText(/Nothing to review/);
});

it("shows the server's reason when a review is refused", async () => {
  m.get.mockResolvedValue(data());
  m.ack.mockResolvedValue({ ok: false, error: "observed_change_not_open" });
  render(createElement(ProductionChangesPanel, { active: true }));
  fireEvent.change(await screen.findByRole("textbox", { name: /What you found/ }), { target: { value: "Approved hotfix INC-412" } });
  fireEvent.click(screen.getByRole("button", { name: "Mark reviewed" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/already reviewed/);
});

it("lets members see changes but not record a review", async () => {
  m.get.mockResolvedValue(data({ canAcknowledge: false }));
  render(createElement(ProductionChangesPanel, { active: true }));
  await screen.findByText(/An owner or admin records the review/);
  expect(screen.queryByRole("button", { name: "Mark reviewed" })).toBeNull();
});

it("links watch setup to the cockpit on the connected server when nothing is watched", async () => {
  m.get.mockResolvedValue(data({ counts: { unexplained30d: 0, observed30d: 0, halted30d: 0, blocked30d: 0, watchedEnvironments: 0 }, watches: [], observed: [] }));
  render(createElement(ProductionChangesPanel, { active: true }));
  fireEvent.click(await screen.findByRole("button", { name: "Set up a change watch" }));
  expect(m.open).toHaveBeenCalledWith("https://v19.acme.example/control/changes");
});

it("says plainly when changes can't be read, and reports the count as unknown", async () => {
  m.get.mockResolvedValue({ ok: false, error: "changes_unavailable" });
  const onReviewCount = vi.fn();
  render(createElement(ProductionChangesPanel, { active: true, onReviewCount }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/could not be read/);
  expect(onReviewCount).toHaveBeenLastCalledWith(undefined);
});

it("looks back 90 days from a picked audit log file, read in the window and never sent", async () => {
  m.get.mockResolvedValue(data({ counts: { unexplained30d: 0, observed30d: 0, halted30d: 0, blocked30d: 0, watchedEnvironments: 0 }, watches: [], observed: [] }));
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  render(createElement(ProductionChangesPanel, { active: true }));
  fireEvent.click(await screen.findByRole("button", { name: "look back at the last 90 days" }));
  expect(screen.getByText(/aws cloudtrail lookup-events/)).toBeTruthy();
  const rec = (id: string, arn: string, name: string) => ({ eventID: id, eventTime: "2026-12-01T10:00:00Z", eventSource: "iam.amazonaws.com", eventName: name, recipientAccountId: "123456789012", readOnly: false, userIdentity: { type: "AssumedRole", arn } });
  const text = JSON.stringify({ Records: [rec("1", "arn:aws:sts::123456789012:assumed-role/github-deploy/run-1", "UpdateRole"), rec("2", "arn:aws:iam::123456789012:user/bob", "AttachRolePolicy")] });
  const file = new File([text], "v19-check.json", { type: "application/json" });
  fireEvent.change(screen.getByLabelText("Audit log export"), { target: { files: [file] } });
  expect(await screen.findByText(/2 changes of 2 in one day were made outside your pipeline, by 2 identities\./)).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: /Your pipeline identities/ }), { target: { value: "github-deploy" } });
  expect(await screen.findByText(/1 change of 2 in one day was made outside your pipeline, by 1 identity\./)).toBeTruthy();
  expect(screen.getByRole("list", { name: "Sensitive changes outside the pipeline" }).textContent).toContain("user/bob");
  fireEvent.click(screen.getByRole("button", { name: "Watch this account from now on" }));
  expect(m.open).toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

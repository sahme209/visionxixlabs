// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ decisions: vi.fn(), answer: vi.fn(), open: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: { getOtherDecisions: m.decisions, answerReleasePause: m.answer } }));
vi.mock("../../../desktop/src/lib/cockpitLinks", () => ({ openCockpitPage: m.open }));

import { ReleasePauses } from "../../../desktop/src/components/deploy/ReleasePauses";
import { needsYouBadges } from "../../../desktop/src/lib/needsYouBadges";
import { alertIntent } from "../../../desktop/src/lib/needsYouAlerts";
import type { NeedsYouCounts, NeedsYouItem } from "../../../desktop/src/lib/needsYouCounts";

const pause = { id: "release_pause:run1", queue: "release_pause", title: "Release 2030.01.02 is paused at “Check the canary” in Production", since: new Date(Date.now() - 30 * 60_000).toISOString(), by: "Dana",
  facts: [{ label: "Release", value: "2030.01.02", mono: true }, { label: "Environment", value: "Production" }] };
const lists = (releasePauses: unknown) => ({ ok: true, data: { access: [], changeTickets: [], batch: [], releasePauses } });
const show = () => render(createElement(ReleasePauses, {}));

beforeEach(() => { vi.clearAllMocks(); m.decisions.mockResolvedValue(lists([pause])); });
afterEach(cleanup);

it("lists a paused release with what each answer does, and asks what was checked before either", async () => {
  show();
  expect(await screen.findByText(pause.title)).toBeTruthy();
  expect(screen.getByText(/Waiting 30 min · started by Dana\. Continue starts the next part and runs every deploy check again\. Stop ends this release here; steps that already ran are not undone\./)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Say in a few words what you checked, then choose again.");
  expect(m.answer).not.toHaveBeenCalled();
});

it("continues with the note, takes the pause off the list and says what happened", async () => {
  m.answer.mockResolvedValue({ ok: true, data: { runId: "run1", outcome: "next_part_started" } });
  show();
  fireEvent.change(await screen.findByLabelText("What you checked"), { target: { value: "Smoke test passed" } });
  m.decisions.mockResolvedValue(lists([]));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("Continued. The next part is starting, and every deploy check runs again.")).toBeTruthy();
  expect(m.answer).toHaveBeenCalledWith("run1", "continue", "Smoke test passed", expect.stringMatching(/^[0-9a-f-]{36}$/));
  expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
});

it("stops a release and says steps already run are not undone", async () => {
  m.answer.mockResolvedValue({ ok: true, data: { runId: "run1", outcome: "stopped" } });
  show();
  fireEvent.change(await screen.findByLabelText("What you checked"), { target: { value: "Canary errors rising" } });
  fireEvent.click(screen.getByRole("button", { name: "Stop the release" }));
  expect(await screen.findByText("Stopped. Steps that already ran are not undone.")).toBeTruthy();
  expect(m.answer.mock.calls[0]![1]).toBe("abort");
});

it("keeps the pause and gives the reason in words when the next part is refused", async () => {
  m.answer.mockResolvedValue({ ok: false, error: "pause_not_yours" });
  show();
  fireEvent.change(await screen.findByLabelText("What you checked"), { target: { value: "Looks fine" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/^This pause isn't yours to answer/);
  expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
});

it("shows nothing when none wait or the server is older, and says so when it can't check", async () => {
  m.decisions.mockResolvedValue(lists([]));
  const none = show();
  await waitFor(() => expect(m.decisions).toHaveBeenCalled());
  expect(none.container.textContent).toBe("");
  cleanup();
  m.decisions.mockResolvedValue({ ok: true, data: { access: [], changeTickets: [], batch: [] } });
  const older = show();
  await waitFor(() => expect(m.decisions).toHaveBeenCalledTimes(2));
  expect(older.container.textContent).toBe("");
  cleanup();
  m.decisions.mockResolvedValue(lists(null));
  show();
  expect(await screen.findByText("Couldn't check for paused releases. Any that wait are still paused.")).toBeTruthy();
});

it("counts on the Deployments badge and opens Approvals", () => {
  const item = { id: pause.id, kind: "decision", queue: "release_pause", title: pause.title, since: pause.since } as NeedsYouItem;
  const badges = needsYouBadges("deployment-requests", { items: [item] } as NeedsYouCounts);
  expect(badges).toEqual([expect.objectContaining({ key: "release_pauses", count: 1, label: "1 release paused until you continue or stop it", intent: { view: "deployment-requests", filter: "approvals_waiting" } })]);
  expect(alertIntent(item)).toEqual({ view: "deployment-requests", filter: "approvals_waiting" });
});

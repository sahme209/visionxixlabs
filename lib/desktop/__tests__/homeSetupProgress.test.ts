import { beforeEach, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ setupProgress: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: client }));

import { readSetupState } from "../../../desktop/src/components/home/SetupChecklist";

beforeEach(() => { client.setupProgress.mockReset(); });

it("maps the cockpit's four steps and summaries onto Home", async () => {
  client.setupProgress.mockResolvedValue({ ok: true, data: { done: 2, total: 4, steps: [
    { id: "connect", done: true, summary: "GitLab connected with 3 repositories." },
    { id: "environments", done: true, summary: "Staging, Production." },
    { id: "deploy", done: false, summary: null },
    { id: "team", done: false, summary: "An owner or admin invitation is waiting to be accepted. This step is done once someone accepts." },
  ] } });
  expect(await readSetupState()).toEqual({
    github: true, environments: true, deploy: false, approver: false,
    notes: { github: "GitLab connected with 3 repositories.", environments: "Staging, Production.", approver: "An owner or admin invitation is waiting to be accepted. This step is done once someone accepts." },
  });
});

it("leaves every step unchecked when setup cannot be read", async () => {
  const unchecked = { github: null, environments: null, deploy: null, approver: null };
  client.setupProgress.mockResolvedValue({ ok: false, error: "setup_unavailable" });
  expect(await readSetupState()).toEqual(unchecked);
  client.setupProgress.mockRejectedValue(new Error("offline"));
  expect(await readSetupState()).toEqual(unchecked);
});

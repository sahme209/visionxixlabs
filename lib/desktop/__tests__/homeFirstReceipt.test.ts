// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ listDeploymentExecutions: vi.fn(), listEnvironments: vi.fn(), releaseEvidencePack: vi.fn(), setupProgress: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: client }));
import { FirstReceipt, readFirstDeploy } from "../../../desktop/src/components/home/FirstReceipt";

beforeEach(() => { Object.values(client).forEach((f) => f.mockReset()); });
afterEach(cleanup);
const sha = "c".repeat(40);
const run = (over: Record<string, unknown>) => ({ id: "r", environmentId: "env_s", repositoryFullName: "acme/api", sourceCommitSha: sha, status: "completed", conclusion: "success", createdAt: "2026-12-03T10:00:00Z", ...over });

it("reads the oldest deploy with a commit, with its environment and outcome", async () => {
  client.listDeploymentExecutions.mockResolvedValue({ ok: true, data: { executions: [run({ createdAt: "2026-12-04T10:00:00Z", sourceCommitSha: "d".repeat(40) }), run({}), run({ createdAt: "2026-12-02T10:00:00Z", sourceCommitSha: null })] } });
  client.listEnvironments.mockResolvedValue({ ok: true, data: { environments: [{ id: "env_s", name: "Staging" }] } });
  expect(await readFirstDeploy()).toEqual({ repository: "acme/api", commit: sha, environment: "Staging", outcome: "Succeeded", at: "2026-12-03T10:00:00Z", signedUpAt: null });
});

it("does not guess when the newest page is full, since the first deploy may be older", async () => {
  client.listDeploymentExecutions.mockResolvedValue({ ok: true, data: { executions: Array.from({ length: 20 }, () => run({})) } });
  client.listEnvironments.mockResolvedValue({ ok: true, data: { environments: [] } });
  expect(await readFirstDeploy()).toBeNull();
});

it("shows the card with a receipt download for two weeks, then hides it", async () => {
  const deploy = { repository: "acme/api", commit: sha, environment: "Staging", outcome: "Succeeded", at: "2026-12-03T10:00:00Z" };
  const { unmount } = render(createElement(FirstReceipt, { read: async () => deploy, now: () => new Date("2026-12-05T00:00:00Z") }));
  expect(await screen.findByRole("heading", { name: "acme/api to Staging" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Download evidence pack" })).toBeTruthy();
  expect(screen.getByText(/offline verifier/)).toBeTruthy();
  unmount();
  render(createElement(FirstReceipt, { read: async () => deploy, now: () => new Date("2026-12-20T00:00:00Z") }));
  await new Promise((r) => setTimeout(r, 0));
  expect(screen.queryByRole("heading", { name: "acme/api to Staging" })).toBeNull();
});

it("says how long sign-up to the first deploy took, and nothing when sign-up is unknown", async () => {
  client.listDeploymentExecutions.mockResolvedValue({ ok: true, data: { executions: [run({})] } });
  client.listEnvironments.mockResolvedValue({ ok: true, data: { environments: [{ id: "env_s", name: "Staging" }] } });
  client.setupProgress.mockResolvedValue({ ok: true, data: { steps: [], done: 0, total: 4, signedUpAt: "2026-12-03T09:37:00Z" } });
  const d = await readFirstDeploy();
  expect(d?.signedUpAt).toBe("2026-12-03T09:37:00Z");
  render(createElement(FirstReceipt, { read: async () => d, now: () => new Date("2026-12-04T00:00:00Z") }));
  expect(await screen.findByText("From sign-up to this deploy: 23 minutes.")).toBeTruthy();
  cleanup();
  render(createElement(FirstReceipt, { read: async () => ({ ...d!, signedUpAt: null }), now: () => new Date("2026-12-04T00:00:00Z") }));
  await screen.findByRole("heading", { name: "acme/api to Staging" });
  expect(screen.queryByText(/From sign-up/)).toBeNull();
});

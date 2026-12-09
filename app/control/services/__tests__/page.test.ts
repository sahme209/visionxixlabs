/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
const io = vi.hoisted(() => ({ repos: vi.fn(), comps: vi.fn(), runs: vi.fn(), envs: vi.fn(), incidents: vi.fn(), releases: vi.fn(), triggers: vi.fn(), keys: vi.fn(), feeds: vi.fn(), readFeed: vi.fn(), feedUpdate: vi.fn(), checkResults: vi.fn(), roles: ["viewer"] as string[] }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect"); }) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => ({ isAuthenticated: true, organizationId: "org_s", roles: io.roles }) }));
vi.mock("@/lib/releaseops/imageFeedsRead", () => ({ readImageFeed: io.readFeed }));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findMany: io.repos }, component: { findMany: io.comps }, deploymentExecution: { findMany: io.runs }, environment: { findMany: io.envs }, deploymentIncident: { findMany: io.incidents }, release: { findMany: io.releases }, pushDeployTrigger: { findMany: io.triggers }, apiKey: { findMany: io.keys }, imageFeed: { findMany: io.feeds, updateMany: io.feedUpdate }, feedDeployTrigger: { findMany: async () => [] }, autoPromotionRule: { findMany: async () => [] }, previewEnvironmentRule: { findMany: async () => [] }, previewEnvironment: { findMany: async () => [] }, blockedRelease: { findMany: async () => [] }, releaseEmailSubscription: { findMany: async () => [] }, releaseSecret: { findMany: async () => [] }, user: { findFirst: async () => ({ email: "me@example.test", emailVerifiedAt: new Date() }) }, deploymentCheckResult: { findMany: io.checkResults } } }));
vi.mock("@/lib/services/inV19Server", () => ({ readInV19: async () => [] }));
import Page from "../page";

beforeEach(() => {
  vi.resetAllMocks();
  io.repos.mockResolvedValue([{ id: "r1", remoteOwner: "acme", remoteName: "api", defaultBranch: "main", codeownersPresent: false, protectedBranches: ["main"] }]);
  io.comps.mockResolvedValue([{ repositoryId: "r1", name: "Payments API", ownerTeamLabel: "payments" }]);
  io.runs.mockResolvedValue([{ repositoryFullName: "acme/api", environmentId: "stg", sourceCommitSha: "abcdef1234", status: "completed", conclusion: "success", createdAt: new Date() }]);
  io.envs.mockResolvedValue([{ id: "stg", name: "Staging", displayOrder: 1 }]);
  io.incidents.mockResolvedValue([]);
  io.releases.mockResolvedValue([]);
  io.triggers.mockResolvedValue([]);
  io.keys.mockResolvedValue([]);
  io.feeds.mockResolvedValue([]);
  io.roles = ["viewer"];
});
afterEach(cleanup);

it("lists services with owners, guardrails and the latest run per environment, scoped to the workspace", async () => {
  render(await Page({}));
  const table = within(screen.getByRole("table"));
  expect(table.getByText("acme/api")).toBeTruthy();
  expect(table.getByText("payments")).toBeTruthy();
  expect(table.getByText("No CODEOWNERS")).toBeTruthy();
  expect(table.getByText("abcdef1")).toBeTruthy();
  expect(io.repos.mock.calls[0][0].where.organizationId).toBe("org_s");
});
it("shows nothing rather than an estimate when records cannot be read", async () => {
  io.runs.mockRejectedValue(new Error("db"));
  render(await Page({}));
  const statuses = screen.getAllByRole("status", { hidden: true }).map((n) => n.textContent);
  expect(statuses).toEqual(["Delivery health could not be read.", expect.stringContaining("The service catalog could not be read"), "Rollouts could not be read."]);
});
it("shows delivery health per environment from the workspace's own runs", async () => {
  io.runs.mockResolvedValue([{ repositoryFullName: "acme/api", environmentId: "stg", sourceCommitSha: "abcdef1234", status: "completed", conclusion: "failure", createdAt: new Date(Date.now() - 3_600_000), completedAt: new Date(Date.now() - 3_000_000), lastObservedAt: null }]);
  render(await Page({}));
  const section = screen.getByRole("region", { name: "Delivery health" });
  expect(section.textContent).toContain("Staging");
  expect(section.textContent).toContain("Degraded");
  expect(section.textContent).toContain("0% of finished runs succeeded.");
  expect(io.runs.mock.calls.every((c) => c[0].where.organizationId === "org_s")).toBe(true);
});
it("scores each service and names the next step, counting incidents through the release's repository", async () => {
  io.incidents.mockResolvedValue([{ releaseId: "rel1", status: "open" }]);
  io.releases.mockResolvedValue([{ id: "rel1", evidenceRepositoryId: "r1" }]);
  render(await Page({}));
  const section = screen.getByRole("region", { name: "Scorecards" });
  expect(section.textContent).toContain("acme/api");
  expect(section.textContent).toContain("4/6");
  expect(section.textContent).toContain("Fails: CODEOWNERS");
  expect(section.textContent).toContain("1 open or mitigated.");
  expect(section.textContent).toContain("Next: Add a CODEOWNERS file");
  expect(io.incidents.mock.calls[0][0].where.organizationId).toBe("org_s");
  expect(io.releases.mock.calls[0][0].where.organizationId).toBe("org_s");
});
it("leaves incidents unknown rather than passing when they cannot be read", async () => {
  io.incidents.mockRejectedValue(new Error("db"));
  render(await Page({}));
  const section = screen.getByRole("region", { name: "Scorecards" });
  expect(section.textContent).toContain("Unknown: No open incidents");
  expect(section.textContent).toContain("4/5");
});
it("groups services by their Backstage system and filters to one system", async () => {
  io.repos.mockResolvedValue([
    { id: "r1", remoteOwner: "acme", remoteName: "api", defaultBranch: "main", codeownersPresent: true, protectedBranches: [], catalogSystem: "checkout" },
    { id: "r2", remoteOwner: "acme", remoteName: "search", defaultBranch: "main", codeownersPresent: true, protectedBranches: [], catalogSystem: "catalog" },
    { id: "r3", remoteOwner: "acme", remoteName: "tools", defaultBranch: "main", codeownersPresent: true, protectedBranches: [] },
  ]);
  io.runs.mockResolvedValue([{ repositoryFullName: "acme/api", environmentId: "stg", sourceCommitSha: "abcdef1234", status: "completed", conclusion: "failure", createdAt: new Date() }]);
  render(await Page({}));
  const nav = within(screen.getByRole("navigation", { name: "Filter services by system" }));
  expect(nav.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([["All", "/control/services"], ["catalog", "/control/services?system=catalog"], ["checkout", "/control/services?system=checkout"], ["Not in a system", "/control/services?system="]]);
  const groups = screen.getAllByRole("rowheader").filter((h) => h.getAttribute("scope") === "rowgroup").map((h) => h.textContent);
  expect(groups).toEqual(["System catalog · 1 service", expect.stringMatching(/^System checkout · 1 service · 1 failing environment · last deployed /), "Not in a system · 1 service"]);
  cleanup();
  render(await Page({ searchParams: Promise.resolve({ system: "checkout" }) }));
  const table = within(screen.getByRole("table"));
  expect(table.getByText("acme/api")).toBeTruthy();
  expect(table.queryByText("acme/search")).toBeNull();
  expect(screen.getByRole("link", { name: "checkout" }).getAttribute("aria-current")).toBe("page");
});
it("shows no system filter when no repository names a system", async () => {
  render(await Page({}));
  expect(screen.queryByRole("navigation", { name: "Filter services by system" })).toBeNull();
});

it("lists Git triggers with their last outcome, and only owners and admins can add or remove them", async () => {
  io.triggers.mockResolvedValue([{ id: "t1", repositoryFullName: "acme/api", branch: "main", environmentId: "stg", event: "workflow_success", workflowName: "CI", apiKeyId: "k1", lastFiredAt: new Date("2026-12-03T10:00:00Z"), lastOutcome: "deploy_approval_required", lastCommitSha: "abcdef1234" }]);
  io.keys.mockResolvedValue([{ id: "k1", name: "Pipeline", prefix: "vxlk_live_abcd", scopes: ["deploy:request"], expiresAt: null }, { id: "k2", name: "Read only", prefix: "vxlk_live_efgh", scopes: ["*"], expiresAt: null }]);
  render(await Page({}));
  fireEvent.click(screen.getByRole("tab", { name: "Automation" }));
  const section = within(screen.getByRole("region", { name: "Git triggers" }));
  expect(section.getByText("acme/api@main")).toBeTruthy();
  expect(section.getByText(/When workflow “CI” succeeds · as Pipeline/)).toBeTruthy();
  expect(section.getByText(/Waiting for approval of this commit/)).toBeTruthy();
  expect(section.queryByRole("button", { name: "Add Git trigger" })).toBeNull();
  expect(section.queryByRole("button", { name: "Remove" })).toBeNull();
  expect(io.triggers.mock.calls[0][0].where.organizationId).toBe("org_s");

  cleanup();
  io.roles = ["admin"];
  render(await Page({ searchParams: Promise.resolve({ trigger: "created" }) }));
  const admin = within(screen.getByRole("region", { name: "Git triggers" }));
  expect(admin.getByRole("button", { name: "Add Git trigger" })).toBeTruthy();
  expect(admin.getByRole("button", { name: "Remove" })).toBeTruthy();
  expect(admin.getByRole("status").textContent).toContain("Git trigger saved");
  const keys = admin.getByRole("combobox", { name: "Deploy as API key" }).querySelectorAll("option");
  expect([...keys].map((o) => o.textContent)).toEqual(["Pipeline (vxlk_live_abcd…)"]);
});
it("asks for a deploy-scoped API key before offering a Git trigger", async () => {
  io.roles = ["owner"];
  io.keys.mockResolvedValue([{ id: "k2", name: "Read only", prefix: "vxlk_live_efgh", scopes: ["*"], expiresAt: null }]);
  render(await Page({}));
  fireEvent.click(screen.getByRole("tab", { name: "Automation" }));
  const section = within(screen.getByRole("region", { name: "Git triggers" }));
  expect(section.getByText(/Create an API key with the/)).toBeTruthy();
  expect(section.queryByRole("button", { name: "Add Git trigger" })).toBeNull();
});
it("shows an image feed's versions with the commit CI built each one from and where it is deployed", async () => {
  const digest = `sha256:${"a".repeat(64)}`;
  io.feeds.mockResolvedValue([{ id: "f1", name: "api-images", kind: "ecr", config: { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/r", repository: "api" }, image: "123456789012.dkr.ecr.us-east-1.amazonaws.com/api", lastReadAt: null, lastError: null }]);
  io.readFeed.mockResolvedValue({ ok: true, versions: [{ tags: ["1.4.0"], digest, pushedAt: "2026-12-01T00:00:00.000Z" }] });
  io.feedUpdate.mockResolvedValue({ count: 1 });
  io.checkResults.mockResolvedValue([{ artifactDigest: digest, releaseRef: "abcdef1234567" }]);
  io.runs.mockResolvedValue([{ artifactDigest: digest, environmentId: "stg", repositoryFullName: "acme/api", sourceCommitSha: "abcdef1234", status: "completed", conclusion: "success", createdAt: new Date() }]);
  render(await Page({ searchParams: Promise.resolve({ feed: "f1" }) }));
  const section = within(screen.getByRole("region", { name: "Image feeds" }));
  expect(section.getByText("123456789012.dkr.ecr.us-east-1.amazonaws.com/api")).toBeTruthy();
  const row = within(section.getByRole("table")).getByRole("row", { name: /1\.4\.0/ });
  expect(row.textContent).toContain("abcdef1");
  expect(row.textContent).toContain("Staging");
  expect(io.readFeed.mock.calls[0][0]).toMatchObject({ kind: "ecr", workspaceId: "org_s", feedName: "api-images" });
  expect(io.feedUpdate).toHaveBeenCalledWith({ where: { id: "f1", organizationId: "org_s" }, data: { lastReadAt: expect.any(Date), lastError: null } });
  expect(section.queryByRole("button", { name: "Add image feed" })).toBeNull();
});
it("explains a feed that could not be read", async () => {
  io.feeds.mockResolvedValue([{ id: "f1", name: "api-images", kind: "acr", config: {}, image: "acme01.azurecr.io/api", lastReadAt: null, lastError: null }]);
  io.readFeed.mockResolvedValue({ ok: false, error: "acr_exchange_http_401" });
  io.feedUpdate.mockResolvedValue({ count: 1 });
  render(await Page({ searchParams: Promise.resolve({ feed: "f1" }) }));
  expect(within(screen.getByRole("region", { name: "Image feeds" })).getByText(/AcrPull/)).toBeTruthy();
});

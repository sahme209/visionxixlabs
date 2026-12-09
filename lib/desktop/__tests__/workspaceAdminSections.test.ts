/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const c = vi.hoisted(() => ({
  listApiKeys: vi.fn(), createApiKey: vi.fn(), revokeApiKey: vi.fn(), rotateApiKey: vi.fn(),
  listDeploymentCheckCatalog: vi.fn(), listRunbooks: vi.fn(), listTenants: vi.fn(), listRollouts: vi.fn(), controlRollout: vi.fn(),
}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: c }));
vi.mock("../../../desktop/src/lib/cockpitOrigin", () => ({ cockpitOrigin: () => "https://visionxixlabs.com" }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));

import { ApiKeysSection, DeploymentChecksSection, RolloutsSection, TenantsSection, WorkspaceRunbooksSection } from "../../../desktop/src/components/WorkspaceAdminSections";

const at = "2026-12-01T00:00:00.000Z";
const key = { id: "k1", name: "ci-deploy", prefix: "vxl_live_ab", env: "live", scopes: ["deploy:request"], createdBy: "a@example.test", lastUsedAt: null, expiresAt: "2099-01-01T00:00:00.000Z", revokedAt: null, createdAt: at, allowedCidrs: [] };

beforeEach(() => {
  vi.clearAllMocks();
  c.listApiKeys.mockResolvedValue({ ok: true, data: { apiKeys: [key, { ...key, id: "k0", name: "old", revokedAt: at }] } });
  c.createApiKey.mockResolvedValue({ ok: true, data: { apiKey: { id: "k2", prefix: "vxl_live_cd", env: "live", scopes: ["secrets:read"], expiresAt: null, plaintext: "vxl_live_cd_SECRET", allowedCidrs: [] } } });
  c.revokeApiKey.mockResolvedValue({ ok: true, data: { revoked: true } });
});
afterEach(() => cleanup());

describe("desktop API keys screen", () => {
  it("only lets owners and admins manage keys", () => {
    render(createElement(ApiKeysSection, { canManage: false }));
    expect(screen.getByText(/Only workspace owners and admins/)).toBeTruthy();
    expect(c.listApiKeys).not.toHaveBeenCalled();
  });

  it("lists active keys, creates a key and shows its secret once, and revokes", async () => {
    render(createElement(ApiKeysSection, { canManage: true }));
    await screen.findByRole("button", { name: "Revoke ci-deploy" });
    expect(screen.queryByRole("button", { name: "Revoke old" })).toBeNull(); // ended keys are not in the active list (the lifeline still shows recent ones in grey)
    expect(screen.getByText(/1 revoked or expired key is kept/)).toBeTruthy();
    expect(screen.queryByPlaceholderText("github-actions-deploy")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New key" }));
    fireEvent.change(screen.getByPlaceholderText("github-actions-deploy"), { target: { value: "deploy-secrets" } });
    fireEvent.click(screen.getByLabelText(/secrets:read/));
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    await screen.findByText("vxl_live_cd_SECRET");
    expect(c.createApiKey).toHaveBeenCalledWith(expect.objectContaining({ name: "deploy-secrets", scopes: expect.arrayContaining(["governance:read", "governance:request", "secrets:read"]), expiresInDays: 30, env: "live" }));
    fireEvent.click(screen.getByRole("button", { name: "I've stored it" }));
    expect(screen.queryByText("vxl_live_cd_SECRET")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Revoke ci-deploy" }));
    expect(c.revokeApiKey).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Revoke now" }));
    await waitFor(() => expect(c.revokeApiKey).toHaveBeenCalledWith("k1"));
  });

  it("opens the form and the one-time secret right under the header, with the keyboard on Copy", async () => {
    c.listApiKeys.mockResolvedValueOnce({ ok: true, data: { apiKeys: [key] } }).mockResolvedValue({ ok: true, data: { apiKeys: [{ ...key, id: "k2", name: "deploy-secrets" }, key] } });
    const { container } = render(createElement(ApiKeysSection, { canManage: true }));
    await screen.findByRole("button", { name: "Revoke ci-deploy" });
    fireEvent.click(screen.getByRole("button", { name: "New key" }));
    const form = screen.getByRole("region", { name: "New key" });
    const firstRow = container.querySelector("#key-k1")!;
    expect(form.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create key" }).className).toContain("btn-primary");
    fireEvent.change(screen.getByPlaceholderText("github-actions-deploy"), { target: { value: "deploy-secrets" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    await screen.findByText("vxl_live_cd_SECRET");
    const secret = container.querySelector("[data-api-key-secret]")!;
    await waitFor(() => expect(container.querySelector("#key-k2")).toBeTruthy());
    expect(secret.compareDocumentPosition(container.querySelector("#key-k2")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy secret" }));
    expect(container.querySelector("#key-k2")!.hasAttribute("data-fresh")).toBe(true);
    expect(container.querySelector("#key-k1")!.hasAttribute("data-fresh")).toBe(false);
  });

  it("shows a failed revoke on the key's own row", async () => {
    c.revokeApiKey.mockResolvedValueOnce({ ok: false, error: "network" });
    const { container } = render(createElement(ApiKeysSection, { canManage: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke ci-deploy" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke now" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("ci-deploy wasn't revoked");
    expect(container.querySelector("#key-k1")!.contains(alert)).toBe(true);
  });

  it("explains a refusal in plain words", async () => {
    c.createApiKey.mockResolvedValueOnce({ ok: false, error: "too_many_keys" });
    render(createElement(ApiKeysSection, { canManage: true }));
    await screen.findByRole("button", { name: "Revoke ci-deploy" });
    fireEvent.click(screen.getByRole("button", { name: "New key" }));
    fireEvent.change(screen.getByPlaceholderText("github-actions-deploy"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    await screen.findByText(/already has 20 active keys/);
  });
});

describe("desktop API key permissions", () => {
  it("groups every permission once, with nothing left out", async () => {
    const { SCOPE_GROUPS } = await import("../../../desktop/src/components/WorkspaceAdminSections");
    const { API_KEY_SCOPE_LABELS } = await import("../../security/apiKeyScopeLabels");
    const grouped = SCOPE_GROUPS.flatMap((g) => g.scopes);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual(API_KEY_SCOPE_LABELS.map((s) => s.id).sort());
    expect(SCOPE_GROUPS.some((g) => g.title === "Other")).toBe(false);
  });

  it("starts from a preset, warns about a key expiring this week, and keeps a key when revoke is cancelled", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    c.listApiKeys.mockResolvedValueOnce({ ok: true, data: { apiKeys: [{ ...key, expiresAt: soon, scopes: ["governance:read", "governance:request"] }] } });
    render(createElement(ApiKeysSection, { canManage: true }));
    await screen.findByRole("button", { name: "Revoke ci-deploy" });
    expect(screen.getByText("expires in 3 days").className).toContain("text-zinc-100");
    expect(screen.getByText("2 permissions")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Revoke ci-deploy" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(c.revokeApiKey).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "New key" }));
    fireEvent.click(screen.getByRole("button", { name: "SIEM export" }));
    expect((screen.getByLabelText(/audit:read/) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/governance:request/) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "Create key" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Give the key a name.")).toBeTruthy();
  });

  it("rotates a key with the chosen overlap and shows the new secret once", async () => {
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
    c.listApiKeys.mockResolvedValue({ ok: true, data: { apiKeys: [{ ...key, expiresAt: soon, createdAt: new Date(Date.now() - 25 * 86_400_000).toISOString() }] } });
    c.rotateApiKey.mockResolvedValueOnce({ ok: true, data: { apiKey: { id: "k2", prefix: "vxl_live_cd", env: "live", scopes: ["deploy:request"], expiresAt: null, plaintext: "vxl_live_rotated", allowedCidrs: [] }, oldKeyEndsAt: new Date(Date.now() + 86_400_000).toISOString() } });
    render(createElement(ApiKeysSection, { canManage: true }));
    expect(await screen.findByText("expires in 5 days: rotate it to keep things working")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rotate ci-deploy" }));
    fireEvent.change(screen.getByLabelText("When the old key stops"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Rotate now" }));
    expect(await screen.findByText("vxl_live_rotated")).toBeTruthy();
    expect(c.rotateApiKey).toHaveBeenCalledWith("k1", 0);
    c.listApiKeys.mockReset();
  });

  it("explains a refused rotation", async () => {
    c.listApiKeys.mockResolvedValueOnce({ ok: true, data: { apiKeys: [key] } });
    c.rotateApiKey.mockResolvedValueOnce({ ok: false, error: "governance_enrolled_credential_increase" });
    render(createElement(ApiKeysSection, { canManage: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Rotate ci-deploy" }));
    fireEvent.click(screen.getByRole("button", { name: "Rotate now" }));
    expect(await screen.findByText(/enrolled in Governance, so the old and new keys can't overlap/)).toBeTruthy();
  });

  it("says when there are no active keys and how to make one", async () => {
    c.listApiKeys.mockResolvedValueOnce({ ok: true, data: { apiKeys: [] } });
    render(createElement(ApiKeysSection, { canManage: true }));
    expect(await screen.findByText(/No active keys\. Create one/)).toBeTruthy();
  });
});

describe("desktop checks, workspace runbooks and tenants screens", () => {
  it("lists checks with their latest result and runbooks with their approvals", async () => {
    c.listDeploymentCheckCatalog.mockResolvedValue({ ok: true, data: { canEdit: false, resultsAvailable: true, checks: [{ key: "unit", name: "Unit tests", kind: "tests", stage: "validate", mode: "blocking", enabled: true, version: 2, updatedAt: at, latest: { status: "failed", reportedAt: at, commit: "b".repeat(40), runUrl: null } }] } });
    c.listRunbooks.mockResolvedValue({ ok: true, data: { runbooks: [{ key: "db-failover", title: "Database failover", trigger: "incident", enabled: true, version: 3, updatedAt: at, invalid: false, steps: [{ title: "Promote replica", approval: "two_admins" }], approvals: { gated: 1, strongest: "two_admins" }, execution: null, recentRuns: [] }] } });
    render(createElement(DeploymentChecksSection));
    await screen.findByText("Unit tests");
    expect(screen.getByText("failed")).toBeTruthy();
    expect(c.listRunbooks).not.toHaveBeenCalled(); // runbooks live on the Runbooks screen only
    cleanup();
    render(createElement(WorkspaceRunbooksSection));
    await screen.findByText("Database failover");
    expect(screen.getByText(/1 needing approval \(two different admins\)/)).toBeTruthy();
  });

  it("says when checks can't be loaded instead of showing an empty list", async () => {
    c.listDeploymentCheckCatalog.mockResolvedValue({ ok: false, error: "deployment_checks_unavailable" });
    c.listRunbooks.mockResolvedValue({ ok: true, data: { runbooks: [] } });
    render(createElement(DeploymentChecksSection));
    await screen.findByText(/Checks couldn.t be loaded/);
    expect(screen.queryByText(/No checks yet/)).toBeNull();
  });

  it("lists tenants with what each environment runs, hiding archived ones until asked", async () => {
    c.listTenants.mockResolvedValue({ ok: true, data: { tenants: [
      { slug: "acme", name: "Acme", ring: 1, archived: false, environments: [{ slug: "acme-prod", name: "Acme prod", tier: "prod", ring: 1, releases: [{ repository: "acme/api", commit: "c".repeat(40), ref: "main", at }] }] },
      { slug: "gone", name: "Gone Co", ring: null, archived: true, environments: [] },
    ] } });
    render(createElement(TenantsSection));
    await screen.findByText("Acme");
    expect(screen.getByText(/acme\/api cccccccccccc/)).toBeTruthy();
    expect(screen.queryByText("Gone Co")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Show 1 archived tenant/));
    expect(screen.getByText("Gone Co")).toBeTruthy();
  });
});

describe("desktop live rollouts screen", () => {
  const rollout = { executionId: "dep_1", environment: { id: "e", name: "Production", slug: "prod" }, repositoryFullName: "acme/shop", sourceRef: "main", sourceCommitSha: "abcdef1234", startedAt: at, strategy: "canary", steps: [10, 50, 100], policyError: null, progress: { phase: "running", state: { stepIndex: 0, stepStartedAt: at, manual: null } }, weight: 10, lastReason: "Error rate 0% over 500 requests is within limits. Holding at 10% for 3 more minutes.", manual: null };
  it("shows the traffic weight and V19's latest decision, and lets an admin abort", async () => {
    c.listRollouts.mockResolvedValue({ ok: true, data: { rollouts: [rollout], canControl: true } });
    c.controlRollout.mockResolvedValue({ ok: true, data: { control: "abort" } });
    render(createElement(RolloutsSection));
    await screen.findByText(/10% on the new version/);
    expect(screen.getByText(/Holding at 10%/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Abort and roll back acme/shop to Production"));
    await screen.findByText(/Aborted\. The workflow sends all traffic back/);
    expect(c.controlRollout).toHaveBeenCalledWith("dep_1", "abort");
  });
  it("offers resume for a paused rollout and no controls to other members", async () => {
    c.listRollouts.mockResolvedValueOnce({ ok: true, data: { rollouts: [{ ...rollout, manual: "pause" }], canControl: true } });
    render(createElement(RolloutsSection));
    await screen.findByText("Resume");
    cleanup();
    c.listRollouts.mockResolvedValueOnce({ ok: true, data: { rollouts: [rollout], canControl: false } });
    render(createElement(RolloutsSection));
    await screen.findByText(/10% on the new version/);
    expect(screen.queryByText("Promote now")).toBeNull();
  });
});


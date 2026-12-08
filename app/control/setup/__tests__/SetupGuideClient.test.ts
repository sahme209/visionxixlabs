/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { SetupGuideClient } from "../SetupGuideClient";
import { buildSetupGuide } from "@/lib/onboarding/setupGuide";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockReset(); });

const fresh = buildSetupGuide({ sourceConnections: 1, environments: 0, deployments: 0, approvers: 1 }, { source: { kind: "github", account: "acme", allRepositories: true }, environments: [], lastDeploy: null, members: 1, approvers: 1 });

describe("SetupGuideClient", () => {
  it("creates Staging and Production, gives Production a one-approver rule and its recommended deploy rule", async () => {
    const calls: Array<{ url: string; body: unknown; method: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url, body, method: String(init.method) });
      const data = url.includes("environment-create") ? { id: `env_${body.slug}`, created: true } : {};
      return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    }));
    render(createElement(SetupGuideClient, { guide: fresh, environments: [], canManage: true }));
    expect(screen.getByText("GitHub connected as acme, all repositories.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create Staging and Production" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(calls).toEqual([
      { url: "/api/dashboard/environment-create", method: "POST", body: { slug: "staging", name: "Staging", tier: "stage" } },
      { url: "/api/dashboard/environment-create", method: "POST", body: { slug: "production", name: "Production", tier: "prod" } },
      { url: "/api/control/environments/approvals", method: "PUT", body: { environmentId: "env_production", level: 1 } },
      { url: "/api/control/branch-policies/recommended", method: "POST", body: {} },
    ]);
  });

  it("says so when Production's deploy rule could not be added", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("recommended")) return new Response("{}", { status: 503 });
      const body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ ok: true, data: { id: `env_${body.slug ?? "x"}` } }), { status: 200 });
    }));
    render(createElement(SetupGuideClient, { guide: fresh, environments: [], canManage: true }));
    fireEvent.click(screen.getByRole("button", { name: "Create Staging and Production" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/deploy rule could not be added/);
  });

  it("says so when the approval rule could not be set", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("approvals")) return new Response("{}", { status: 503 });
      const body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ ok: true, data: { id: `env_${body.slug}` } }), { status: 200 });
    }));
    render(createElement(SetupGuideClient, { guide: fresh, environments: ["Staging"], canManage: true }));
    fireEvent.click(screen.getByRole("button", { name: "Create Production" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/approval rule could not be set/);
  });

  it("shows who to ask instead of buttons for members who are not owners or admins", () => {
    render(createElement(SetupGuideClient, { guide: fresh, environments: [], canManage: false }));
    expect(screen.queryByRole("button", { name: /Create/ })).toBeNull();
    expect(screen.getAllByText(/Only an owner or admin can do this step/).length).toBeGreaterThan(0);
  });

  it("offers an owner 'Let <name> approve Production' and posts it, with the Approver invite as a link", async () => {
    const team = buildSetupGuide({ sourceConnections: 1, environments: 2, deployments: 1, approvers: 1, otherApprovers: 0 }, { source: null, environments: [], lastDeploy: null, members: 2, approvers: 1, otherApprovers: 0, candidates: [{ userId: "u_m", name: "Morgan Lee" }] });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { groupName: "Production approvers", approvers: 3, changed: true } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(SetupGuideClient, { guide: team, environments: ["Staging", "Production"], canManage: true, isOwner: true, candidates: [{ userId: "u_m", name: "Morgan Lee" }] }));
    expect(screen.getByText(/^Morgan Lee joined as an approver\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Invite an approver" }).getAttribute("href")).toBe("/control/members?template=approver#invite-heading");
    fireEvent.click(screen.getByRole("button", { name: "Let Morgan Lee approve Production" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/control/approvers/production", expect.objectContaining({ method: "POST", body: JSON.stringify({ userId: "u_m" }) }));
  });

  it("shows why letting someone approve was refused, and offers it only to an owner", async () => {
    const team = buildSetupGuide({ sourceConnections: 1, environments: 2, deployments: 1, approvers: 1 }, { source: null, environments: [], lastDeploy: null, members: 2, approvers: 1 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "no_production" }), { status: 409 })));
    const { unmount } = render(createElement(SetupGuideClient, { guide: team, environments: [], canManage: true, isOwner: true, candidates: [{ userId: "u_m", name: "Morgan Lee" }] }));
    fireEvent.click(screen.getByRole("button", { name: "Let Morgan Lee approve Production" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no Production environment yet/);
    unmount();
    render(createElement(SetupGuideClient, { guide: team, environments: [], canManage: true, isOwner: false, candidates: [{ userId: "u_m", name: "Morgan Lee" }] }));
    expect(screen.queryByRole("button", { name: /approve Production/ })).toBeNull();
    expect(screen.getByText("An owner chooses who approves Production.")).toBeTruthy();
  });
});

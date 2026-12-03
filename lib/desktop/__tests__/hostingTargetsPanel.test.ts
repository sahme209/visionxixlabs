/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { desktopClient } from "../../../desktop/src/lib/desktopClient";
import { HostingTargetsPanel } from "../../../desktop/src/views/SettingsView";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("HostingTargetsPanel (V19 Hosting in the desktop app)", () => {
  it("shows each hosted app with its server state, domains and last rollout, and links to the cockpit", async () => {
    vi.spyOn(desktopClient, "listHostingTargets").mockResolvedValue({ ok: true, data: { targets: [
      { id: "t1", repositoryFullName: "acme/api", slot: "acme-api-staging", port: 3000, healthPath: "/health", domains: ["staging.api.example.com"],
        server: { id: "s1", name: "oracle-ashburn", health: "online", lastSeenAt: null },
        rollouts: [{ id: "r1", image: "ghcr.io/acme/api@sha256:abc", commitSha: "0123456789abcdef", status: "failed", reason: "health_check_failed", createdAt: "2026-12-03T00:00:00Z", finishedAt: null }] },
      { id: "t2", repositoryFullName: "acme/web", slot: "acme-web-staging", port: 8080, healthPath: "/", domains: [],
        server: { id: "s1", name: "oracle-ashburn", health: "waiting_for_agent", lastSeenAt: null }, rollouts: [] },
    ] } } as never);
    render(createElement(HostingTargetsPanel, { environmentId: "env-staging" }));
    expect(await screen.findByText(/oracle-ashburn \(Online\)/)).toBeTruthy();
    expect(screen.getByText(/staging\.api\.example\.com/)).toBeTruthy();
    expect(screen.getByText(/Last rollout: Failed · 0123456 · health_check_failed/)).toBeTruthy();
    expect(screen.getByText(/Waiting for the agent/)).toBeTruthy();
    expect(screen.getByText(/Not deployed yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Manage hosting in the cockpit" })).toBeTruthy();
  });

  it("says plainly when nothing is hosted and when loading fails", async () => {
    const list = vi.spyOn(desktopClient, "listHostingTargets").mockResolvedValue({ ok: true, data: { targets: [] } } as never);
    render(createElement(HostingTargetsPanel, { environmentId: "env-dev" }));
    expect(await screen.findByText(/No apps hosted on your own servers/)).toBeTruthy();
    cleanup();
    list.mockResolvedValue({ ok: false, error: "hosting_unavailable" } as never);
    render(createElement(HostingTargetsPanel, { environmentId: "env-dev" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});

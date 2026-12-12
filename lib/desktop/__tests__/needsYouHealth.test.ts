/** @vitest-environment jsdom */
import {afterEach, beforeEach, expect, it, vi} from "vitest";

const m = vi.hoisted(() => ({health: vi.fn(), empty: vi.fn()}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: {
  config: {apiBase: "https://workspace.example.test", sessionToken: "t"},
  listDeployApprovalsToDecide: m.empty, listGatewayRequestsToDecide: m.empty, listDeploymentExecutions: m.empty, getProductionChanges: m.empty,
  getWatchAttention: m.empty, getGuard: m.empty, getOnCall: m.empty, getOtherDecisions: m.empty, getWorkspaceHealth: m.health,
}}));
vi.mock("../../../desktop/src/lib/ticketDirectoryClient", () => ({readTicketDirectory: vi.fn().mockResolvedValue(undefined)}));

import {readNeedsYou, needsYouKnown} from "../../../desktop/src/lib/needsYouCounts";
import {needsYouBadges} from "../../../desktop/src/lib/needsYouBadges";
import {alertsFor, alertIntent} from "../../../desktop/src/lib/needsYouAlerts";
import {needsYouIntent} from "../../../desktop/src/components/Gravity";
import type {VerifiedDesktopIdentity} from "../../../desktop/src/lib/desktopClient";

const as = (role: string) => ({kind: "desktop_session", userId: "u1", organizationId: "ws", role, displayName: "Sam", capabilities: ["workspace:read"]}) as unknown as VerifiedDesktopIdentity;
const scene = {tone: "bad", headline: "1 area needs you now", sub: "", unknown: [], lines: [
  {id: "audit_trail", label: "Audit trail", tone: "bad", headline: "Audit sealing stopped", bad: 1, wait: 0, href: "/control/audit-security#audit-trail-health"},
  {id: "api_keys", label: "API keys", tone: "wait", headline: "A key is old", bad: 0, wait: 1, href: "/control/settings?section=api-keys"},
  {id: "sign_in", label: "Company sign-in", tone: "unknown", headline: "Not known right now", bad: 0, wait: 0, href: "/control/settings"},
]};

beforeEach(() => { m.empty.mockResolvedValue({ok: false}); m.health.mockResolvedValue({ok: true, data: {scene}}); });
afterEach(() => vi.clearAllMocks());

it("lists workspace health areas that need someone now for owners and admins", async () => {
  for (const role of ["owner", "admin"]) {
    const counts = await readNeedsYou(as(role), new AbortController().signal);
    expect(counts.health).toBe(1);
    const item = counts.items.find(i => i.kind === "health");
    expect(item).toMatchObject({id: "health:audit_trail:1", title: "Audit trail: Audit sealing stopped", detail: "1 problem needs you now"});
    expect(needsYouKnown(counts)).toBe(true);
    expect(needsYouBadges("settings", counts)).toEqual([expect.objectContaining({key: "health", count: 1, tone: "amber", intent: {view: "settings", filter: "audit"}})]);
    expect(alertIntent(item!)).toEqual({view: "settings", filter: "audit"});
    expect(needsYouIntent(item!)).toEqual({view: "settings", filter: "audit"});
    expect(alertsFor([item!])).toEqual([expect.objectContaining({title: "Workspace health needs you", body: "Audit trail: Audit sealing stopped"})]);
  }
});

it("never reads it for other roles", async () => {
  const counts = await readNeedsYou(as("operator"), new AbortController().signal);
  expect(m.health).not.toHaveBeenCalled();
  expect(counts.health).toBeUndefined();
});

it("an unread health check makes no item and no count, never zero", async () => {
  m.health.mockResolvedValue({ok: false, error: {code: "workspace_health_unavailable"}});
  expect((await readNeedsYou(as("owner"), new AbortController().signal)).health).toBeUndefined();
  m.health.mockRejectedValue(new Error("offline"));
  const counts = await readNeedsYou(as("owner"), new AbortController().signal);
  expect(counts.health).toBeUndefined();
  expect(counts.items).toEqual([]);
});

it("several areas alert together", () => {
  const items = [{id: "health:a:1", kind: "health" as const, title: "Audit trail: x"}, {id: "health:b:2", kind: "health" as const, title: "Webhooks: y"}];
  expect(alertsFor(items)[0]).toMatchObject({title: "2 workspace health areas need you", body: "Audit trail: x · Webhooks: y"});
});

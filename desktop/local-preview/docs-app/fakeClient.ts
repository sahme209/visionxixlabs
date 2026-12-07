// Sample-data desktop client for documentation captures. Every record is the
// product's own example company (Northwind Bank); nothing reaches a service.
import * as real from "../../src/lib/desktopClient.ts";
import { DATA } from "./sampleData";
export const legacyApiError = real.legacyApiError;
export const v1ApiError = real.v1ApiError;
export const DesktopClient = real.DesktopClient;
const calls: string[] = ((window as any).__calls = []);
const ok = (data: unknown) => Promise.resolve({ ok: true, data });
const identity = {
  userId: "u_alex", kind: "desktop_session", organizationId: "ws_northwind", email: "alex.rivera@northwind.example", displayName: "Alex Rivera",
  workspaceName: "Northwind Bank", workspaceNamed: true, role: "owner", capabilities: ["deploy", "approve", "admin", "github:read", "workspace:read", "members:manage", "members:read", "connections:manage", "api_keys:manage"],
  access: { allowed: true, code: "active", title: "Active", message: "", planTier: "team", billingStatus: "active", accessRequestPath: "/plans", pricingPath: "/plans" },
};
const base: Record<string, unknown> = {
  config: { apiBase: "https://visionxixlabs.com", sessionToken: "axm.desk.preview" },
  isPreviewMode: false,
  hasAuth: () => true,
  verifyCurrentCredential: () => ok(identity),
  getContextRevision: () => 1,
  setSession: () => {}, setApiBase: () => {},
  integrationValidationRecoverySnapshot: () => "",
};
export const desktopClient: any = new Proxy(base, { get: (o, k: string) => {
  if (k in o) return o[k];
  if (typeof k !== "string" || k === "then") return undefined;
  if (k.startsWith("subscribe")) return () => () => {};
  return (...args: unknown[]) => { calls.push(k); const d = (DATA as any)[k]; return d === undefined ? Promise.resolve({ ok: false, error: "preview_unavailable" }) : typeof d === "function" ? d(...args) : ok(d); };
} });

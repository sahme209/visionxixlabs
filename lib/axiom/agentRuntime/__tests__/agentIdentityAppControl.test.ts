import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { workspaceAgentIdentity: { findUnique: mocks.findUnique } } }));

import { normalizeAgentIdentityInput } from "../agentIdentityPolicy";

describe("Agent identity app control setting", () => {
  const base = { displayName: "V19", enabled: true, allowedTools: ["list_environments"] };
  it("accepts off, ask and auto", () => {
    for (const appControl of ["off", "ask", "auto"]) expect(normalizeAgentIdentityInput({ ...base, appControl })).toMatchObject({ appControl });
  });
  it("leaves the setting unchanged when it is not sent", () => {
    expect(normalizeAgentIdentityInput(base)).not.toHaveProperty("appControl");
  });
  it("refuses anything else", () => {
    expect(normalizeAgentIdentityInput({ ...base, appControl: "always" })).toBeNull();
    expect(normalizeAgentIdentityInput({ ...base, appControl: true })).toBeNull();
  });
});

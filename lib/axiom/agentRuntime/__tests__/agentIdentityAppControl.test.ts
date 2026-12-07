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

describe("Agent identity background model setting", () => {
  const base = { displayName: "V19", enabled: true, allowedTools: ["list_environments"] };
  it("accepts a concrete gateway model", () => {
    expect(normalizeAgentIdentityInput({ ...base, backgroundModel: "anthropic/claude-haiku-4.5" })).toMatchObject({ backgroundModel: "anthropic/claude-haiku-4.5" });
  });
  it("reads empty or null as the same model as the Agent", () => {
    expect(normalizeAgentIdentityInput({ ...base, backgroundModel: "" })).toMatchObject({ backgroundModel: null });
    expect(normalizeAgentIdentityInput({ ...base, backgroundModel: null })).toMatchObject({ backgroundModel: null });
  });
  it("leaves the saved choice alone when it is not sent", () => {
    expect(normalizeAgentIdentityInput(base)).not.toHaveProperty("backgroundModel");
  });
  it("refuses managed routes and anything that is not a model id", () => {
    for (const backgroundModel of ["service-default", "vmc/cheap", "haiku", 3, {}]) expect(normalizeAgentIdentityInput({ ...base, backgroundModel })).toBeNull();
  });
});

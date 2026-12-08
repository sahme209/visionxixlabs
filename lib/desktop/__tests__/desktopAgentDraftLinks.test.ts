// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const { invoke, handlers, listenMock } = vi.hoisted(() => {
  const handlers: Array<() => void> = [];
  return { invoke: vi.fn(), handlers, listenMock: { listen: async (_event: string, handler: () => void) => { handlers.push(handler); return () => undefined; } } };
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
// The desktop source imports its own copy of @tauri-apps/api (desktop/node_modules), so mock that file too.
vi.mock("@tauri-apps/api/event", () => listenMock);
vi.mock("../../../desktop/node_modules/@tauri-apps/api/event.js", () => listenMock);

import { useAgentDraftLinks } from "../../../desktop/src/lib/useAgentDraftLinks";

describe("desktop Agent draft links", () => {
  beforeEach(() => { (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}; invoke.mockReset(); handlers.length = 0; });
  afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; });

  it("leaves the draft pending until the workspace is ready", () => {
    const onDraft = vi.fn();
    renderHook(() => useAgentDraftLinks(false, onDraft));
    expect(invoke).not.toHaveBeenCalled();
    expect(onDraft).not.toHaveBeenCalled();
  });

  it("takes a pending draft once ready and again on each new link", async () => {
    invoke.mockResolvedValueOnce("Deploy web to staging").mockResolvedValueOnce(null).mockResolvedValueOnce("Roll back api");
    const onDraft = vi.fn();
    renderHook(() => useAgentDraftLinks(true, onDraft));
    await waitFor(() => expect(onDraft).toHaveBeenCalledWith("Deploy web to staging"));
    expect(invoke).toHaveBeenCalledWith("take_agent_draft_link");
    await waitFor(() => expect(handlers).toHaveLength(1));
    handlers[0]!();
    handlers[0]!();
    await waitFor(() => expect(onDraft).toHaveBeenCalledWith("Roll back api"));
    expect(onDraft).toHaveBeenCalledTimes(2);
  });

  it("ignores an older app without draft links", async () => {
    invoke.mockRejectedValue(new Error("unknown command"));
    const onDraft = vi.fn();
    renderHook(() => useAgentDraftLinks(true, onDraft));
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(onDraft).not.toHaveBeenCalled();
  });

  it("only fills the Agent box, never sends", async () => {
    const { readFileSync } = await import("node:fs");
    const app = readFileSync("desktop/src/App.tsx", "utf8");
    expect(app).toMatch(/useAgentDraftLinks\(booted && verifiedConfig === desktopClient\.config, text => offerAgentDraft\(text\)\)/);
  });
});

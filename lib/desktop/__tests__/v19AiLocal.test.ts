/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }));

import { LOCAL_V19_AI_SETUP, localV19AiStatus, runLocalV19AiTask } from "../../../desktop/src/lib/v19AiLocal";
import { LocalV19AiPanel } from "../../../desktop/src/components/LocalV19AiPanel";

afterEach(() => { cleanup(); vi.resetAllMocks(); });

const verdict = { verdict: "block", failed_rules: ["POL-SEPARATION"], explanation: "The author approved their own change.", next_steps: ["Get an independent reviewer."] };

describe("free starter AI on this device", () => {
  it("reports each local state and treats a missing bridge as unavailable", async () => {
    tauri.invoke.mockResolvedValueOnce({ running: false, slotModel: null });
    expect(await localV19AiStatus()).toEqual({ state: "not_running" });
    tauri.invoke.mockResolvedValueOnce({ running: true, slotModel: null });
    expect(await localV19AiStatus()).toEqual({ state: "slot_missing" });
    tauri.invoke.mockResolvedValueOnce({ running: true, slotModel: "v19-ai:latest" });
    expect(await localV19AiStatus()).toEqual({ state: "ready", model: "v19-ai:latest" });
    tauri.invoke.mockRejectedValueOnce(new Error("no bridge"));
    expect(await localV19AiStatus()).toEqual({ state: "unavailable" });
  });

  it("sends the contract prompt and schema to the slot model only, and validates the reply", async () => {
    tauri.invoke.mockResolvedValueOnce({ content: JSON.stringify(verdict), outputTokens: 42 });
    const result = await runLocalV19AiTask("policy_explain", "facts", { state: "ready", model: "v19-ai" });
    expect(result).toMatchObject({ ok: true, output: verdict, outputTokens: 42 });
    const [command, args] = tauri.invoke.mock.calls[0];
    expect(command).toBe("local_model_chat");
    expect(args.request).toMatchObject({ model: "v19-ai", user: "facts" });
    expect(args.request.system).toContain("never approve or execute");
    expect(args.request.schema).toMatchObject({ additionalProperties: false });
  });

  it("refuses malformed replies and does nothing when not set up", async () => {
    tauri.invoke.mockResolvedValueOnce({ content: '{"verdict":"maybe"}', outputTokens: 1 });
    expect(await runLocalV19AiTask("policy_explain", "x", { state: "ready", model: "v19-ai" })).toMatchObject({ ok: false, reason: "invalid_reply" });
    expect(await runLocalV19AiTask("policy_explain", "x", { state: "not_running" })).toMatchObject({ ok: false, reason: "not_ready" });
    expect(tauri.invoke).toHaveBeenCalledTimes(1);
  });

  it("shows setup commands, then runs the sample check when ready", async () => {
    tauri.invoke.mockResolvedValueOnce({ running: true, slotModel: null });
    render(createElement(LocalV19AiPanel));
    expect(await screen.findByText(/v19-ai model is not installed/)).toBeTruthy();
    expect(screen.getByText(LOCAL_V19_AI_SETUP[1], { exact: false })).toBeTruthy();

    tauri.invoke.mockResolvedValueOnce({ running: true, slotModel: "v19-ai" });
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    const tryIt = await screen.findByRole("button", { name: "Try a sample policy check" });
    tauri.invoke.mockResolvedValueOnce({ content: JSON.stringify(verdict), outputTokens: 10 });
    fireEvent.click(tryIt);
    expect(await screen.findByText("The author approved their own change.")).toBeTruthy();
  });
});

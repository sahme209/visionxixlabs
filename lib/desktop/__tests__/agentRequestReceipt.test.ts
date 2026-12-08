/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
import { desktopClient } from "../../../desktop/src/lib/desktopClient";
import { UsageReceipt } from "../../../desktop/src/views/AgentChatView";

const usage = { decisionSteps: 2, inputTokens: 1200, outputTokens: 300, totalTokens: 1500 };

describe("the Agent's latest request receipt", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("shows what the request cost in cents, from the server", async () => {
    const read = vi.spyOn(desktopClient, "agentRequestReceipt").mockResolvedValue({ ok: true, data: { chargedCents: 4, settlingAtMostCents: 0, calls: 2, text: "This request: 4¢ of AI credit (2 model calls)." } });
    render(createElement(UsageReceipt, { usage: { ...usage, receiptRef: "agent_msg_0b7d1a6e-6f9e-4c3a-9a51-2f6f5f0f1a2b" } }));
    expect((await screen.findByTestId("agent-request-receipt")).textContent).toBe("This request: 4¢ of AI credit (2 model calls).");
    expect(read).toHaveBeenCalledWith("agent_msg_0b7d1a6e-6f9e-4c3a-9a51-2f6f5f0f1a2b");
    expect(screen.getByText(/Usage and billing/)).toBeTruthy();
  });

  it("shows only steps and tokens when the server gives no receipt, never a made-up price", async () => {
    const read = vi.spyOn(desktopClient, "agentRequestReceipt");
    render(createElement(UsageReceipt, { usage }));
    expect(screen.getByText(/2 decision steps/)).toBeTruthy();
    expect(screen.queryByTestId("agent-request-receipt")).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});

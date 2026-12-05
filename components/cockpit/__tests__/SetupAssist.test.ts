// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SetupAssist } from "../SetupAssist";

const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SetupAssist", () => {
  it("shows the price first, proposes values, and fills the form only when asked", async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });
      if (!init?.method) return json({ ok: true, data: { available: true, price: { kind: "credits", cents: 2 }, example: "Our Forgejo is at git.acme.dev" } });
      if (body.action === "propose") return json({ ok: true, data: { proposalId: "sa_00000000-0000-0000-0000-000000000000", proposal: { values: { baseUrl: "https://git.acme.dev" }, skipped: [], summary: "Your Forgejo server.", steps: ["Create a token under Settings, Applications and paste it."] }, lines: [{ field: "baseUrl", label: "Server address", shown: "https://git.acme.dev" }] } });
      return json({ ok: true, data: { recorded: true } });
    }));
    const onApply = vi.fn();
    render(createElement(SetupAssist, { task: "code_connect_server", onApply }));
    expect(await screen.findByText("· about 2¢ per use")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Let the Agent set this up/ }));
    fireEvent.change(screen.getByLabelText("What should the Agent set up?"), { target: { value: "Our Forgejo is at git.acme.dev" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose values" }));
    expect(await screen.findByText("https://git.acme.dev")).toBeTruthy();
    expect(screen.getByText(/Create a token under Settings/)).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Fill the form" }));
    expect(onApply).toHaveBeenCalledWith({ baseUrl: "https://git.acme.dev" });
    expect(await screen.findByText(/The Agent filled 1 field/)).toBeTruthy();
    expect(calls.map((c) => c.body?.action)).toEqual([undefined, "propose", "used"]);
  });

  it("stays out of the way when AI is off, and offers credits when they ran out", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: true, data: { available: false, reason: "ai_off", example: "" } })));
    const { container, unmount } = render(createElement(SetupAssist, { task: "hosting_add_server", onApply: () => {} }));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
    unmount();
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: true, data: { available: false, reason: "no_credits", example: "" } })));
    render(createElement(SetupAssist, { task: "hosting_add_server", onApply: () => {} }));
    expect(await screen.findByRole("link", { name: "Add credits" })).toBeTruthy();
  });
});

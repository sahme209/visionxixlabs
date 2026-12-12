/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiKeysManager } from "../ApiKeysManager";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ApiKeysManager release agent preset", () => {
  it("creates a 90-day deploy-only key with the preset", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => ({ json: async () => (init?.method === "POST" ? { ok: true, apiKey: { plaintext: "axm_live_x" } } : { ok: true, apiKeys: [] }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(ApiKeysManager));
    fireEvent.click(await screen.findByRole("button", { name: "Release agent preset" }));
    expect((screen.getByRole("checkbox", { name: /deploy:request/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /governance:request/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => (i as RequestInit | undefined)?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === "POST")!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toMatchObject({ name: "release-agent", scopes: ["deploy:request", "deploy:annotate", "deploy:slots", "deploy:lanes"], expiresInDays: 90 });
  });
});

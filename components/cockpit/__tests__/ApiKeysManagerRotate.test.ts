/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiKeysManager } from "../ApiKeysManager";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const DAY = 86_400_000;
const iso = (d: number) => new Date(Date.now() + d * DAY).toISOString();
const keys = [
  { id: "k1", name: "ci-deploy", prefix: "vxlk_live_aaaa", env: "live", scopes: ["deploy:request"], createdBy: "a@example.test", lastUsedAt: iso(-1), expiresAt: iso(3), revokedAt: null, rotatedAt: null, createdAt: iso(-27), allowedCidrs: [] },
  { id: "k2", name: "old-siem", prefix: "vxlk_live_bbbb", env: "live", scopes: ["audit:read"], createdBy: "a@example.test", lastUsedAt: iso(-40), expiresAt: iso(50), revokedAt: null, rotatedAt: null, createdAt: iso(-40), allowedCidrs: [] },
];

describe("ApiKeysManager rotation", () => {
  it("advises on expiring and unused keys and rotates with the chosen overlap", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => ({ json: async () => (init?.method === "POST" ? { ok: true, apiKey: { plaintext: "vxlk_live_newsecret" }, oldKeyEndsAt: iso(7) } : { ok: true, apiKeys: keys }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(ApiKeysManager));
    expect(await screen.findByText("expires in 3 days: rotate it to keep things working")).toBeTruthy();
    expect(screen.getByText("unused for 40 days: revoke it if nothing needs it")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Rotate" })[0]!);
    fireEvent.change(screen.getByLabelText("When the old key stops"), { target: { value: "168" } });
    fireEvent.click(screen.getByRole("button", { name: "Rotate now" }));
    expect(await screen.findByText("vxlk_live_newsecret")).toBeTruthy();
    const post = fetchMock.mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === "POST")!;
    expect(post[0]).toBe("/api/control/api-keys/k1/rotate");
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ overlapHours: 168 });
    expect(screen.getByRole("status").textContent).toMatch(/ci-deploy was rotated.*old key works until/);
  });
  it("explains why a rotation was refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => ({ json: async () => (init?.method === "POST" ? { ok: false, error: "too_many_keys" } : { ok: true, apiKeys: keys }) })));
    render(createElement(ApiKeysManager));
    fireEvent.click((await screen.findAllByRole("button", { name: "Rotate" }))[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Rotate now" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("20 active keys"));
  });
});

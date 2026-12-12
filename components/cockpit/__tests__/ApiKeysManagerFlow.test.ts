/** @vitest-environment jsdom */
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ApiKeysManager } from "../ApiKeysManager";
import { API_KEY_SCOPE_GROUPS, API_KEY_SCOPE_LABELS } from "@/lib/security/apiKeyScopeLabels";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const DAY = 86_400_000;
const iso = (d: number) => new Date(Date.now() + d * DAY).toISOString();
const key = (id: string, name: string, extra: object = {}) => ({ id, name, prefix: `vxlk_live_${id}`, env: "live", scopes: ["deploy:request"], createdBy: "a@example.test", lastUsedAt: iso(-1), expiresAt: iso(20), revokedAt: null, rotatedAt: null, createdAt: iso(-10), allowedCidrs: [], ...extra });

/** Round 108: one list, the form opens under the header, every one-time secret shows where the click was. */
describe("ApiKeysManager flow", () => {
  it("opens the form from New key and shows the secret under the header with Copy focused and the new row marked", async () => {
    let list = [key("aa", "ci-deploy")];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
      if (init?.method === "POST") { list = [key("bb", "github-actions", { createdAt: iso(0) }), ...list]; return { json: async () => ({ ok: true, apiKey: { id: "bb", plaintext: "vxlk_live_bb_secret" } }) }; }
      return { json: async () => ({ ok: true, apiKeys: list }) };
    }));
    render(createElement(ApiKeysManager));
    expect(screen.queryByLabelText("Name")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "New key" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "github-actions" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));
    const secret = await screen.findByText("vxlk_live_bb_secret");
    const panel = secret.closest("[data-key-secret]") as HTMLElement;
    expect(panel.textContent).toContain("github-actions was created");
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Copy key" })));
    expect(screen.queryByLabelText("Name")).toBeNull();
    await waitFor(() => expect(document.getElementById("key-bb")?.hasAttribute("data-fresh")).toBe(true));
    fireEvent.click(within(panel).getByRole("button", { name: "I've stored it" }));
    expect(screen.queryByText("vxlk_live_bb_secret")).toBeNull();
  });

  it("shows a rotated key's secret inside the row that was rotated", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => ({ json: async () => (init?.method === "POST" ? { ok: true, apiKey: { id: "cc", plaintext: "vxlk_live_cc_secret" }, oldKeyEndsAt: iso(1) } : { ok: true, apiKeys: [key("aa", "ci-deploy"), key("zz", "other")] }) })));
    render(createElement(ApiKeysManager));
    fireEvent.click((await screen.findAllByRole("button", { name: "Rotate" }))[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Rotate now" }));
    const secret = await screen.findByText("vxlk_live_cc_secret");
    expect(document.getElementById("key-aa")!.contains(secret)).toBe(true);
  });

  it("says on the key's row when a revoke fails, with Try again", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => ({ json: async () => (init?.method === "DELETE" ? { ok: false, error: "unavailable" } : { ok: true, apiKeys: [key("aa", "ci-deploy")] }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(ApiKeysManager));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("ci-deploy wasn't revoked, so it still works.");
    expect(document.getElementById("key-aa")!.contains(alert)).toBe(true);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === "DELETE")).toHaveLength(2));
  });

  it("opens the form at once when there are no keys and lists every permission in a group", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({ ok: true, apiKeys: [] }) })));
    render(createElement(ApiKeysManager));
    expect(await screen.findByLabelText("Name")).toBeTruthy();
    const grouped = API_KEY_SCOPE_GROUPS.flatMap((g) => g.scopes);
    expect(new Set(grouped)).toEqual(new Set(API_KEY_SCOPE_LABELS.map((s) => s.id)));
    expect(screen.getAllByRole("checkbox")).toHaveLength(API_KEY_SCOPE_LABELS.length);
  });

  it("keeps the layout rules in cockpit.css", () => {
    const css = readFileSync("components/cockpit/cockpit.css", "utf8");
    const block = css.slice(css.indexOf("/* Round 108"));
    expect(block).toMatch(/\.cockpit-key-row-main \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto;/);
    expect(block).toMatch(/\.cockpit-keys-scopes \{ columns: 2; \}/);
    expect(block).toMatch(/\.cockpit-keys-scopes > div \{ break-inside: avoid;/);
  });
});

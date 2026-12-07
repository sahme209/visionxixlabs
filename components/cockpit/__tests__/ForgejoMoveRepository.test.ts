/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ForgejoMoveRepository, readinessSummary, sortReadiness } from "../ForgejoMoveRepository";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const items = [
  { id: "server", state: "ready" as const, label: "Server", detail: "Connected" },
  { id: "ci", state: "work" as const, label: "CI", detail: "1 workflow needs macOS" },
  { id: "name", state: "blocked" as const, label: "Name", detail: "Taken" },
  { id: "size", state: "work" as const, label: "Size", detail: "Large" },
];

it("puts blockers first, keeps server order within a state, and counts in plain words", () => {
  expect(sortReadiness(items).map((i) => i.id)).toEqual(["name", "ci", "size", "server"]);
  expect(readinessSummary(items)).toBe("1 blocked · 2 need a look · 1 ready");
  expect(readinessSummary([items[1]])).toBe("1 needs a look");
});

it("offers the real move straight after a matching rehearsal and checks it at once", async () => {
  const plan = (mode: string, name: string) => ({ ok: true, data: { repository: "acme/app", mode, target: { owner: "dana", name }, serverUrl: "https://code.example.com", readiness: { canStart: true, items: [items[0]] } } });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ ok: true, data: { repository: "acme/app", mode: "rehearsal", target: { owner: "dana", name: "app-rehearsal-20261207" }, url: "https://code.example.com/dana/app-rehearsal-20261207", comparison: { matches: true, complete: true, branches: { total: 3, missing: [], different: [] }, tags: { total: 1, missing: [], different: [] } } } });
    const query = new URL(url, "https://v19.test").searchParams;
    if (!query.get("repository")) return Response.json({ ok: true, data: { repositories: ["acme/app"] } });
    return Response.json(query.get("mode") === "move" ? plan("move", "app") : plan("rehearsal", "app-rehearsal-20261207"));
  });
  vi.stubGlobal("fetch", fetch);
  render(createElement(ForgejoMoveRepository, {}));

  fireEvent.change(await screen.findByLabelText("Repository on GitHub"), { target: { value: "acme/app" } });
  fireEvent.click(screen.getByRole("button", { name: "Check readiness" }));
  expect(await screen.findByText(/Ready to start/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Start rehearsal" }));
  const moveNow = await screen.findByRole("button", { name: "Now move acme/app" });
  fireEvent.click(moveNow);

  expect(await screen.findByPlaceholderText("github_pat_…")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Move to V19 Code" })).toBeTruthy();
  expect((screen.getByLabelText("Name on V19 Code") as HTMLInputElement).value).toBe("app");
  expect((within(screen.getByRole("group", { name: "What to do" })).getByLabelText("Move") as HTMLInputElement).checked).toBe(true);
  const lastGet = String(fetch.mock.calls.at(-1)?.[0]);
  expect(lastGet).toContain("mode=move");
  expect(lastGet).not.toContain("targetName=");
});

it("starts in move mode when the page says the move is next", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, data: { repositories: ["acme/app"] } })));
  render(createElement(ForgejoMoveRepository, { initialMode: "move" as const }));
  expect((await screen.findByLabelText("Move") as HTMLInputElement).checked).toBe(true);
});

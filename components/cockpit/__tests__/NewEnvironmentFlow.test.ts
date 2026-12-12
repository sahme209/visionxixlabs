/** @vitest-environment jsdom */
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
import { NewEnvironment, newEnvironmentError } from "../NewEnvironment";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockReset(); });
const heading = createElement("h2", null, "Environment approvals");
const ok = (data: object) => ({ ok: true, json: async () => ({ ok: true, data }) });

/** Round 109: a new environment is made in Governance, under the heading, with slug and tier following the name. */
describe("cockpit New environment", () => {
  it("opens under the heading, fills slug and tier from the name, and leaves a lasting line after creating", async () => {
    const fetchMock = vi.fn(async () => ok({ id: "env_1", slug: "eu-production", name: "EU Production", tier: "prod", created: true }));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(createElement(NewEnvironment, { heading, canManage: true, environmentCount: 2 }));
    expect(screen.queryByLabelText("Display name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New environment" }));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "EU Production" } });
    expect((screen.getByLabelText("Slug") as HTMLInputElement).value).toBe("eu-production");
    expect((screen.getByLabelText("Tier") as HTMLSelectElement).value).toBe("prod");
    expect(screen.getByText(/starts with no approval rule/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create environment" }));
    const line = await screen.findByRole("status");
    expect(line.textContent).toBe("EU Production (eu-production) was created. Give it an approval rule in the list below.");
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ name: "EU Production", slug: "eu-production", tier: "prod" });
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByLabelText("Display name")).toBeNull();
    // Once the refreshed list has the row, it is marked.
    const row = document.createElement("div"); row.setAttribute("data-env-slug", "eu-production"); document.body.appendChild(row);
    view.rerender(createElement(NewEnvironment, { heading, canManage: true, environmentCount: 3 }));
    await waitFor(() => expect(row.hasAttribute("data-fresh")).toBe(true));
    row.remove();
  });

  it("keeps a slug or tier the person chose and explains a bad slug before sending", () => {
    vi.stubGlobal("fetch", vi.fn());
    render(createElement(NewEnvironment, { heading, canManage: true, environmentCount: 1 }));
    fireEvent.click(screen.getByRole("button", { name: "New environment" }));
    fireEvent.change(screen.getByLabelText("Tier"), { target: { value: "qa" } });
    fireEvent.change(screen.getByLabelText("Slug"), { target: { value: "-bad" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Staging" } });
    expect((screen.getByLabelText("Slug") as HTMLInputElement).value).toBe("-bad");
    expect((screen.getByLabelText("Tier") as HTMLSelectElement).value).toBe("qa");
    expect(screen.getByText(/Slugs use lowercase letters/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Create environment" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says a taken slug changed nothing, inside the form", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ id: "env_1", slug: "staging", name: "Staging", tier: "stage", created: false })));
    render(createElement(NewEnvironment, { heading, canManage: true, environmentCount: 1 }));
    fireEvent.click(screen.getByRole("button", { name: "New environment" }));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Staging" } });
    fireEvent.click(screen.getByRole("button", { name: "Create environment" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already exists \(Staging\). Nothing was changed/);
    expect(screen.getByLabelText("Display name")).toBeTruthy();
  });

  it("is open with no environments, and hidden from people who can't create them", () => {
    render(createElement(NewEnvironment, { heading, canManage: true, environmentCount: 0 }));
    expect(screen.getByLabelText("Display name")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    cleanup();
    render(createElement(NewEnvironment, { heading, canManage: false, environmentCount: 0 }));
    expect(screen.queryByLabelText("Display name")).toBeNull();
    expect(screen.queryByRole("button", { name: "New environment" })).toBeNull();
  });

  it("words every server refusal plainly", () => {
    expect(newEnvironmentError("forbidden_role")).toMatch(/owner or admin/);
    expect(newEnvironmentError("governance_configuration_mutation_unavailable")).toMatch(/desktop app/);
    expect(newEnvironmentError(undefined)).toMatch(/Nothing was changed/);
  });

  it("is wired into Governance with marked rows and its styles", () => {
    const page = readFileSync("app/control/governance/page.tsx", "utf8");
    expect(page).toContain("<NewEnvironment canManage={canManage}");
    expect(page).toContain("data-env-slug={environment.slug}");
    const css = readFileSync("components/cockpit/cockpit.css", "utf8");
    expect(css).toMatch(/\.cockpit-envnew-fields \{[^}]*grid-template-columns/);
    expect(css).toContain(".cockpit-env-row[data-fresh]");
  });
});

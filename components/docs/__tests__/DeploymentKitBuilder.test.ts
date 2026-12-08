/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeploymentKitBuilder } from "../DeploymentKitBuilder";

const manifest = { ok: true, data: { tag: "desktop-v0.1.40", publishedAt: "2026-12-07T12:00:00.000Z", assets: { "windows-x64": { fileName: "V19_0.1.40_x64_en-US.msi", digest: null }, "macos-arm": { fileName: "V19_0.1.40_aarch64.dmg", digest: null }, "macos-intel": null, "linux-x64": { fileName: "V19_0.1.40_amd64.deb", digest: null } } } };
const fetcher = vi.fn();
beforeEach(() => { fetcher.mockReset(); vi.stubGlobal("fetch", fetcher); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("fills commands with the live release and updates as settings change", async () => {
  fetcher.mockResolvedValue(Response.json(manifest));
  render(createElement(DeploymentKitBuilder));
  expect(await screen.findByText("0.1.40")).toBeTruthy();
  expect(document.body.textContent).toContain("msiexec /i V19_0.1.40_x64_en-US.msi");
  fireEvent.change(screen.getByLabelText(/Organization name/), { target: { value: "Acme IT" } });
  expect(document.body.textContent).toContain("-Name ManagedBy -PropertyType String -Value 'Acme IT'");
  expect(screen.getByText(/1 setting in the kit/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Jamf Pro/ }));
  expect(screen.getByRole("button", { name: "Download v19-settings.mobileconfig" })).toBeTruthy();
  expect(document.body.textContent).toContain("hdiutil attach V19_0.1.40_aarch64.dmg");
});

it("says plainly when the release list can't be reached and keeps <version>", async () => {
  fetcher.mockResolvedValue(new Response("nope", { status: 503 }));
  render(createElement(DeploymentKitBuilder));
  expect(await screen.findByText(/Couldn't reach the release list/)).toBeTruthy();
  expect(document.body.textContent).toContain("V19_<version>_x64_en-US.msi");
});

it("flags a bad workspace ID next to its field and leaves it out of the kit", async () => {
  fetcher.mockResolvedValue(Response.json(manifest));
  render(createElement(DeploymentKitBuilder));
  await screen.findByText("0.1.40");
  const ids = screen.getByLabelText(/Allowed workspace IDs/);
  fireEvent.change(ids, { target: { value: "not valid!" } });
  expect(ids.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText(/is not a workspace ID/)).toBeTruthy();
  expect(document.body.textContent).toContain("Remove-ItemProperty -Path $key -Name AllowedWorkspaceIds");
});

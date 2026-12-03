// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: any) => createElement("a", { ...props, href }, children) }));
import { SandboxClient } from "../sandbox/SandboxClient";

beforeEach(() => { window.sessionStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const boot = async () => { render(createElement(SandboxClient)); await act(async () => {}); };
const rowButton = (name: string, index = 0) => screen.getAllByRole("button", { name })[index]!;

it("walks staging, refused self-approval, second-person approval and the audit log", async () => {
  await boot();
  fireEvent.click(rowButton("Deploy to production"));
  expect(screen.getByRole("alert").textContent).toContain("hasn't succeeded in staging");
  fireEvent.click(rowButton("Deploy to staging"));
  await act(async () => { vi.advanceTimersByTime(5000); });
  expect(screen.getAllByText("Succeeded").length).toBeGreaterThan(0);
  fireEvent.click(rowButton("Deploy to production"));
  fireEvent.click(screen.getByRole("button", { name: /^Approve as Alex/ }));
  expect(screen.getByRole("alert").textContent).toContain("can't approve it");
  fireEvent.click(screen.getByRole("button", { name: /Priya Shah/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Approve as Priya/ }));
  await act(async () => { vi.advanceTimersByTime(5000); });
  expect(screen.getByText(/Approved payments-api v2.4.0 to production \(requested by Alex Rivera\)/)).toBeTruthy();
  expect(JSON.parse(window.sessionStorage.getItem("v19-sandbox-v1")!).services[0].deployed.production.version).toBe("v2.4.0");
});

it("keeps progress in this tab and resets to the seed", async () => {
  await boot();
  fireEvent.click(screen.getByLabelText("Freeze production"));
  cleanup();
  await boot();
  expect((screen.getByLabelText("Freeze production") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reset sandbox" }));
  expect((screen.getByLabelText("Freeze production") as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText(/nothing is sent anywhere|Every request, approval/)).toBeTruthy();
});

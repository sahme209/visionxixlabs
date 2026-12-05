// @vitest-environment jsdom
import { createElement, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectAppSnapshot, runAppPlan, APP_CONTROL_EXCLUDE_ATTR } from "../../../desktop/src/lib/appControlRunner";
import { AppControlOverlay } from "../../../desktop/src/components/AppControlOverlay";

afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.useRealTimers(); });

function screenHtml() {
  document.body.innerHTML = `
    <div>
      <button data-help-id="deploy.new">New deploy</button>
      <button data-help-id="deploy.approve">Approve</button>
      <input data-help-id="deploy.title" aria-label="Title" />
      <input data-help-id="deploy.secret" type="password" aria-label="Password" />
      <select data-help-id="deploy.env" aria-label="Environment"><option value="dev">Dev</option><option value="stg">Staging</option></select>
      <div hidden><button data-help-id="tickets.new">Hidden</button></div>
      <div ${APP_CONTROL_EXCLUDE_ATTR}><button data-help-id="agent.workspace.request">Send</button></div>
    </div>`;
}

describe("app control runner", () => {
  it("shows the Agent only visible, allowed controls outside its own chat", () => {
    screenHtml();
    const snapshot = collectAppSnapshot("deployment-requests");
    expect(snapshot.controls.map(control => control.id)).toEqual(["deploy.new", "deploy.title", "deploy.env"]);
    expect(snapshot.controls.find(control => control.id === "deploy.env")?.options).toEqual(["Dev", "Staging"]);
  });

  it("clicks, types and chooses on the real controls", async () => {
    screenHtml();
    const clicked = vi.fn();
    document.querySelector<HTMLButtonElement>('[data-help-id="deploy.new"]')!.addEventListener("click", clicked);
    const report = await runAppPlan({ summary: "x", steps: [
      { action: "click", target: "deploy.new" },
      { action: "type", target: "deploy.title", text: "Release 1.4" },
      { action: "select", target: "deploy.env", value: "Staging" },
    ] }, { openView: vi.fn(), shouldStop: () => false, pace: 0 });
    expect(report).toEqual({ outcome: "completed", done: 3, total: 3 });
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(document.querySelector<HTMLInputElement>('[data-help-id="deploy.title"]')!.value).toBe("Release 1.4");
    expect(document.querySelector<HTMLSelectElement>('[data-help-id="deploy.env"]')!.value).toBe("stg");
  });

  it("refuses blocked, password and off-screen controls even if a plan names them", async () => {
    screenHtml();
    const approve = vi.fn();
    document.querySelector('[data-help-id="deploy.approve"]')!.addEventListener("click", approve);
    for (const target of ["deploy.approve", "deploy.secret", "tickets.new", "agent.workspace.request"]) {
      const report = await runAppPlan({ summary: "x", steps: [{ action: target === "deploy.secret" ? "type" : "click", target, text: "x" } as never] }, { openView: vi.fn(), shouldStop: () => false, pace: 0 });
      expect(report.outcome).toBe("failed");
    }
    expect(approve).not.toHaveBeenCalled();
  });

  it("stops when the person presses Stop", async () => {
    screenHtml();
    let stop = false;
    const openView = vi.fn(() => { stop = true; });
    const report = await runAppPlan({ summary: "x", steps: [{ action: "open_view", view: "tickets" }, { action: "click", target: "deploy.new" }] }, { openView, shouldStop: () => stop, pace: 0 });
    expect(report).toMatchObject({ outcome: "stopped", done: 1, total: 2 });
  });
});

describe("app control overlay", () => {
  it("asks first in ask mode and reports a decline", () => {
    const onFinished = vi.fn();
    render(createElement(AppControlOverlay, { run: { id: "r1", mode: "ask", message: "", plan: { summary: "Start a deploy", steps: [{ action: "open_view", view: "deployment-requests" }] } }, openView: vi.fn(), onFinished }));
    expect(screen.getByText("Start a deploy")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onFinished).toHaveBeenCalledWith({ outcome: "declined", done: 0, total: 1 });
  });

  it("shows who is driving, runs the plan and can be stopped with Esc", async () => {
    vi.useFakeTimers();
    const onFinished = vi.fn();
    const openView = vi.fn();
    function Harness() {
      const [run] = useState({ id: "r2", mode: "auto" as const, message: "", plan: { summary: "Open tickets", steps: [{ action: "open_view" as const, view: "tickets" as const }, { action: "wait" as const, ms: 2000 }] } });
      return createElement(AppControlOverlay, { run, openView, onFinished });
    }
    render(createElement(Harness));
    expect(screen.getByText(/V19 is using the app/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(openView).toHaveBeenCalledWith("tickets");
    fireEvent.keyDown(window, { key: "Escape" });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(onFinished).toHaveBeenCalledWith(expect.objectContaining({ outcome: "stopped" }));
  });
});

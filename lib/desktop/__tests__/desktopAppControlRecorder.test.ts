// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { appendRecordedStep, attachAppRecorder } from "../../../desktop/src/lib/appControlRecorder";
import { APP_CONTROL_EXCLUDE_ATTR } from "../../../desktop/src/lib/appControlRunner";
import type { AppControlStep } from "../../../lib/axiom/agentRuntime/appControl";

afterEach(() => { document.body.innerHTML = ""; });

describe("Teach mode recorder", () => {
  it("records clicks, typing and choices on labelled controls only", () => {
    document.body.innerHTML = `
      <button data-help-id="deploy.new">New</button>
      <button data-help-id="deploy.approve">Approve</button>
      <button>Unlabelled</button>
      <input data-help-id="deploy.title" aria-label="Title" />
      <input data-help-id="deploy.pw" type="password" />
      <select data-help-id="deploy.env" aria-label="Environment"><option value="dev">Dev</option><option value="stg">Staging</option></select>
      <div ${APP_CONTROL_EXCLUDE_ATTR}><button data-help-id="agent.workspace.request">Send</button></div>`;
    const steps: AppControlStep[] = [];
    const detach = attachAppRecorder(step => steps.push(step));
    for (const id of ["deploy.new", "deploy.approve", "agent.workspace.request"]) document.querySelector<HTMLElement>(`[data-help-id="${id}"]`)!.click();
    (document.querySelector("button:not([data-help-id])") as HTMLElement).click();
    const title = document.querySelector<HTMLInputElement>('[data-help-id="deploy.title"]')!;
    title.value = "Release 1.4"; title.dispatchEvent(new Event("change", { bubbles: true }));
    const pw = document.querySelector<HTMLInputElement>('[data-help-id="deploy.pw"]')!;
    pw.value = "hunter2"; pw.dispatchEvent(new Event("change", { bubbles: true }));
    const env = document.querySelector<HTMLSelectElement>('[data-help-id="deploy.env"]')!;
    env.value = "stg"; env.dispatchEvent(new Event("change", { bubbles: true }));
    detach();
    document.querySelector<HTMLElement>('[data-help-id="deploy.new"]')!.click();
    expect(steps).toEqual([
      { action: "click", target: "deploy.new", note: "Click “New”" },
      { action: "type", target: "deploy.title", text: "Release 1.4", note: "Type “Release 1.4” into “Title”" },
      { action: "select", target: "deploy.env", value: "Staging", note: "Choose “Staging” in “Environment”" },
    ]);
    expect(JSON.stringify(steps)).not.toContain("hunter2");
  });

  it("keeps only the last text typed into a field and the last screen opened", () => {
    let steps: AppControlStep[] = [{ action: "open_view", view: "tickets" }];
    steps = appendRecordedStep(steps, { action: "type", target: "a", text: "R" });
    steps = appendRecordedStep(steps, { action: "type", target: "a", text: "Release" });
    steps = appendRecordedStep(steps, { action: "open_view", view: "docs" });
    steps = appendRecordedStep(steps, { action: "open_view", view: "deployment-requests" });
    expect(steps).toEqual([{ action: "open_view", view: "tickets" }, { action: "type", target: "a", text: "Release" }, { action: "open_view", view: "deployment-requests" }]);
  });
});

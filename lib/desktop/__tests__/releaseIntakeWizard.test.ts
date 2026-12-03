/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { DeploymentIntakeForm } from "../../../desktop/src/views/DeploymentRequestsView";
import { desktopClient } from "../../../desktop/src/lib/desktopClient";
import { defaultIntakeWindow, intakeServerIssue, isPullRequestUrl, windowIssue } from "../../../desktop/src/lib/releaseIntakeValidation";

const environments = [
  { id: "e2", slug: "production", name: "Production", tier: "production", displayOrder: 2, hasApprovalPolicy: true, createdAtIso: "2026-11-01T00:00:00Z" },
  { id: "e1", slug: "staging", name: "Staging", tier: "staging", displayOrder: 1, hasApprovalPolicy: false, createdAtIso: "2026-11-01T00:00:00Z" },
];

beforeEach(() => {
  vi.spyOn(desktopClient, "listEnvironments").mockResolvedValue({ ok: true, data: { environments } });
  vi.spyOn(desktopClient, "createDeploymentRequest").mockResolvedValue({ ok: false, error: "unused" });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function field(label: string) { return screen.getByLabelText(label) as HTMLInputElement; }
function type(label: string, value: string) { fireEvent.change(field(label), { target: { value } }); }
function next() { fireEvent.click(screen.getByRole("button", { name: "Continue" })); }
function alertText() { return screen.queryByRole("alert")?.textContent ?? ""; }

function completeWindow() {
  type("Request title", "Payments release");
}
function completeScope(pr = "https://github.com/acme/api/pull/42") {
  type("Applications (comma or line separated)", "payments");
  type("Clients (comma or line separated)", "Acme");
  type("Deployment owner", "dana@example.test");
  type("Application owner", "ali@example.test");
  type("Escalation owner", "esc@example.test");
  type("Repository URLs", "https://github.com/acme/api");
  type("Production PR URLs", pr);
  type("Source branch", "release/1.2");
}

describe("release intake helpers", () => {
  it("prefills a real window starting at the next full hour, two hours long", () => {
    const window = defaultIntakeWindow(new Date(2026, 11, 3, 9, 17));
    expect(window).toEqual({ windowStart: "2026-12-03T10:00", windowEnd: "2026-12-03T12:00" });
    expect(windowIssue(window.windowStart, window.windowEnd)).toBeUndefined();
    expect(windowIssue("2026-12-03T12:00", "2026-12-03T10:00")).toMatch(/end after it starts/);
  });
  it.each([
    ["https://github.com/acme/api/pull/42", true],
    ["https://gitlab.com/group/sub/api/-/merge_requests/7", true],
    ["https://bitbucket.org/acme/api/pull-requests/3", true],
    ["not a url", false],
    ["https://github.com/acme/api", false],
    ["ftp://github.com/acme/api/pull/42", false],
  ])("recognises pull request link %s", (value, ok) => expect(isPullRequestUrl(value)).toBe(ok));
  it("maps server issues to the owning step without raw field paths", () => {
    const issue = intakeServerIssue("productionPrUrls.0: Invalid URL");
    expect(issue?.step).toBe(1);
    expect(issue?.message).not.toMatch(/productionPrUrls|Invalid URL/);
    expect(intakeServerIssue("workflowName: Method, workflow, environment, and exact inputs are required. · windowStartUtc: Deployment window must contain valid UTC instants with start before end.")?.step).toBe(0);
    expect(intakeServerIssue("workflow_source_unverified")?.step).toBe(2);
    expect(intakeServerIssue("something else")).toBeUndefined();
  });
});

describe("New release intake wizard", () => {
  it("starts with a usable window and refuses an end before the start on step 1", () => {
    render(createElement(DeploymentIntakeForm, { onCreated: vi.fn() }));
    expect(field("Window start").value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:00$/);
    expect(field("Window end").value).not.toBe("");
    completeWindow();
    type("Window end", "2020-01-01T00:00");
    next();
    expect(alertText()).toBe("The window must end after it starts. Choose a later end time.");
    expect(screen.getByText(/Step 1 of 5/)).toBeTruthy();
  });

  it("refuses a production PR value that isn't a pull request link on step 2", () => {
    render(createElement(DeploymentIntakeForm, { onCreated: vi.fn() }));
    completeWindow(); next();
    completeScope("not a url");
    next();
    expect(alertText()).toMatch(/"not a url" isn't a pull request link/);
    expect(alertText()).not.toMatch(/productionPrUrls/);
    expect(screen.getByText(/Step 2 of 5/)).toBeTruthy();
  });

  it("offers the workspace's environments and requires the workflow fields on step 3", async () => {
    render(createElement(DeploymentIntakeForm, { onCreated: vi.fn() }));
    completeWindow(); next(); completeScope(); next();
    const picker = await screen.findByRole("combobox", { name: "Target environment" }) as HTMLSelectElement;
    await waitFor(() => expect(picker.disabled).toBe(false));
    expect([...picker.options].map(option => option.value)).toEqual(["", "staging", "production"]);
    type("Deployment method", "GitHub Actions");
    type("Workflow name / trigger", "deploy.yml");
    fireEvent.change(picker, { target: { value: "production" } });
    next();
    expect(alertText()).toBe("Select Read workflow fields so V19 can check this workflow's inputs, or add the inputs it needs.");
    expect(screen.getByText(/Step 3 of 5/)).toBeTruthy();
  });

  it("jumps to the step that owns a server refusal and explains it plainly", async () => {
    vi.spyOn(desktopClient, "createDeploymentRequest").mockResolvedValue({ ok: false, error: "productionPrUrls.0: Invalid URL" });
    const view = render(createElement(DeploymentIntakeForm, { onCreated: vi.fn(), revision: { id: "r1", version: 1, intake: {
      title: "Payments", requestClass: "planned_release", windowStartUtc: "2026-12-04T10:00:00Z", windowEndUtc: "2026-12-04T12:00:00Z", displayTimeZone: "UTC",
      changeTypes: ["bug_fix"], applications: ["payments"], clients: ["Acme"], deploymentContact: "d", applicationContact: "a", escalationContact: "e",
      repositoryUrls: ["https://github.com/acme/api"], productionPrUrls: ["https://github.com/acme/api/pull/1"], sourceBranch: "s", targetBranch: "main",
      deploymentMethod: "GitHub Actions", workflowName: "deploy.yml", targetEnvironment: "staging", workflowInputs: { client: "Acme" },
      lowerEnvironmentTested: ["staging"], validationSteps: [{ instruction: "check", owner: "devops" }], expectedProductionResult: "ok",
      rollbackAvailability: "yes", rollbackSteps: [{ instruction: "revert", owner: "o" }], facts: [{ value: "fact", sourceEvidenceId: "ev", confirmedBy: "me" }],
    } } }));
    vi.spyOn(desktopClient, "reviseDeploymentRequest").mockResolvedValue({ ok: false, error: "productionPrUrls.0: Invalid URL" });
    for (let step = 0; step < 4; step += 1) next();
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() => expect(screen.getByText(/Step 2 of 5/)).toBeTruthy());
    expect(alertText()).toMatch(/full link/);
    expect(alertText()).not.toMatch(/productionPrUrls|Invalid URL/);
  });
});

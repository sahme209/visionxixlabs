/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
import { JobLogViewer, RunWorkflowButton } from "../CodeActions";
import { runStateText } from "../CodeActionsView";
import { parseJobLog } from "@/lib/integrations/forgejo/actionLog";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const LOG = [
  "2026-12-05T10:00:00Z runner received task 3 of job build, be triggered by event: push",
  "2026-12-05T10:00:02Z ⭐ Run Main Install",
  "2026-12-05T10:00:03Z added 812 packages",
  "2026-12-05T10:00:04Z ✅  Success - Main Install",
  "2026-12-05T10:00:05Z ⭐ Run Main Test",
  "2026-12-05T10:00:06Z ::warning::slow test",
  "2026-12-05T10:00:07Z Error: expected 5, got 6",
  "2026-12-05T10:00:08Z ❌  Failure - Main Test",
  "2026-12-05T10:00:09Z 🏁  Job failed",
].join("\n");

describe("JobLogViewer", () => {
  it("opens the failed step, lists problems, and searches across steps", () => {
    const { sections } = parseJobLog(LOG);
    render(createElement(JobLogViewer, { sections, durations: sections.map(() => "1s") }));
    expect(screen.getByRole("button", { name: /Test/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: /Install/ }).getAttribute("aria-expanded")).toBe("false");
    const problems = screen.getByRole("list", { name: "Errors and warnings" });
    expect(problems.textContent).toContain("Error: expected 5, got 6");
    expect(problems.textContent).toContain("slow test");
    expect(screen.queryByText(/received task/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Show runner details"));
    fireEvent.click(screen.getByRole("button", { name: /Set up job/ }));
    expect(screen.getByText(/received task/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Search the log"), { target: { value: "812" } });
    expect(screen.getByText("added 812 packages")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Test/ })).toBeNull();
    expect(screen.getByText("1 match")).toBeTruthy();
  });
});

describe("RunWorkflowButton", () => {
  it("parses inputs, starts the run and refreshes", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(RunWorkflowButton, { repository: "acme/api", workflows: [{ id: "ci.yml", name: "CI" }], branches: ["main", "feature"], defaultBranch: "feature" }));
    fireEvent.click(screen.getByRole("button", { name: "Run workflow" }));
    fireEvent.change(screen.getByPlaceholderText("suite=payments"), { target: { value: "suite = payments\n\ndry=true" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(screen.getByText(/Started/)).toBeTruthy());
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ repository: "acme/api", workflow: "ci.yml", ref: "feature", inputs: { suite: "payments", dry: "true" } });
  });
  it("explains bad inputs and server refusals", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "forgejo_conflict" }), { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(RunWorkflowButton, { repository: "acme/api", workflows: [{ id: "ci.yml", name: "CI" }], branches: ["main"], defaultBranch: "main" }));
    fireEvent.click(screen.getByRole("button", { name: "Run workflow" }));
    fireEvent.change(screen.getByPlaceholderText("suite=payments"), { target: { value: "no equals sign" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(screen.getByText(/one per line \("no equals sign"\)/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText("suite=payments"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(screen.getByText(/workflow_dispatch/, { selector: "p[aria-live]" })).toBeTruthy());
  });
  it("hides itself when there is nothing to run", () => {
    const { container } = render(createElement(RunWorkflowButton, { repository: "acme/api", workflows: [], branches: ["main"], defaultBranch: "main" }));
    expect(container.innerHTML).toBe("");
  });
});

describe("run state text", () => {
  it("names each state", () => {
    expect(runStateText("completed", "failure")).toMatch(/fail/i);
    expect(runStateText("in_progress", null)).toMatch(/running/i);
  });
});

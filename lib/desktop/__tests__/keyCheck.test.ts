/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: tauri.open }));

import { KEY_KIND_ADVICE, keyCheckSummary, runKeyCheck } from "../../../desktop/src/lib/keyCheck";
import { AgentKeyCheck } from "../../../desktop/src/components/AgentKeyCheck";

afterEach(() => { cleanup(); vi.resetAllMocks(); });

const report = {
  findings: [
    { provider: "aws", kind: "aws_access_key", location: "/Users/sam/.aws/credentials", label: "prod" },
    { provider: "database", kind: "database_password", location: "/Users/sam/AxiomAgent/repos/shop/.env", label: "DATABASE_URL" },
  ],
  checked: ["environment variables", "/Users/sam/.aws/credentials"],
  checked_at: "2026-12-03T12:00:00Z",
};

describe("desktop key check", () => {
  it("calls the native scan and accepts only known shapes", async () => {
    tauri.invoke.mockResolvedValueOnce(report);
    const ok = await runKeyCheck(["/repo"]);
    expect(tauri.invoke).toHaveBeenCalledWith("run_key_check", { repositoryPaths: ["/repo"] });
    expect(ok).toMatchObject({ ok: true, report: { findings: report.findings } });

    tauri.invoke.mockResolvedValueOnce({ ...report, findings: [{ provider: "aws", kind: "secret_value", location: "x", label: null }] });
    expect((await runKeyCheck()).ok).toBe(false);
    tauri.invoke.mockRejectedValueOnce(new Error("unknown command"));
    expect(await runKeyCheck()).toMatchObject({ ok: false, message: expect.stringContaining("Update the desktop app") });
  });

  it("summarizes honestly, including an empty result", () => {
    expect(keyCheckSummary({ findings: [], checked: [], checked_at: "" })).toMatch(/No long-lived/);
    expect(keyCheckSummary(report as never)).toBe("2 long-lived keys an agent on this computer could read.");
  });

  it("lists each finding with where it is and what to use instead, and links the docs", async () => {
    tauri.invoke.mockResolvedValueOnce(report);
    render(createElement(AgentKeyCheck));
    expect(tauri.invoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Check this computer" }));
    expect(await screen.findByText("2 long-lived keys an agent on this computer could read.")).toBeTruthy();
    expect(screen.getByText("/Users/sam/.aws/credentials", { selector: "p" })).toBeTruthy();
    expect(screen.getByText(KEY_KIND_ADVICE.aws_access_key)).toBeTruthy();
    expect(screen.getByText(KEY_KIND_ADVICE.database_password)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /short-lived access instead/ }));
    expect(tauri.open).toHaveBeenCalledWith("https://visionxixlabs.com/docs/agent-gateway#key-check");
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
  });

  it("shows the native error instead of an empty result", async () => {
    tauri.invoke.mockRejectedValueOnce(new Error("no bridge"));
    render(createElement(AgentKeyCheck));
    fireEvent.click(screen.getByRole("button", { name: "Check this computer" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn't available/);
  });
});

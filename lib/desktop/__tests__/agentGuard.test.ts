/** @vitest-environment jsdom */
import { execFileSync } from "node:child_process";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
import { AgentGuardSetup } from "../../../desktop/src/components/AgentGuardSetup";
import { guardSetupSteps } from "../../../desktop/src/lib/agentGuard";

afterEach(cleanup);

it("walks through key, install, config and settings file for each agent", () => {
  render(createElement(AgentGuardSetup));
  expect(screen.getByText(/guard config --for claude-code/)).toBeTruthy();
  expect(screen.getByText(/\.claude\/settings\.json/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cursor" }));
  expect(screen.getByText(/guard config --for cursor/)).toBeTruthy();
  expect(screen.getByText(/\.cursor\/hooks\.json/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "GitHub Copilot" }));
  expect(screen.getByText(/guard config --for copilot/)).toBeTruthy();
  expect(screen.getByText(/\.github\/hooks\/v19-guard\.json/)).toBeTruthy();
  expect(screen.getByText(/does not cover Copilot cloud agent/)).toBeTruthy();
});

it("the config command it shows is one the CLI accepts", () => {
  for (const agent of ["claude-code", "cursor", "copilot"] as const) {
    const command = guardSetupSteps(agent)[2].command!;
    const args = command.split(" ").slice(1);
    const out = execFileSync("python3", ["sdk/python/vxl_cli.py", ...args], { encoding: "utf8" });
    const config = JSON.parse(out);
    const entry = agent === "cursor" ? config.hooks.beforeShellExecution[0] : agent === "copilot" ? config.hooks.preToolUse[0] : config.hooks.PreToolUse[0].hooks[0];
    expect(entry.command ?? entry.bash).toMatch(new RegExp(`vxl_cli\\.py guard --for ${agent}$`));
  }
});

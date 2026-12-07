/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it } from "vitest";
import { buildCodePath, type CodePathInput } from "@/lib/integrations/forgejo/codePath";
import { CodePathRail, stepHref } from "../CodePathRail";

afterEach(cleanup);
const NOW = new Date("2026-12-07T12:00:00Z");
const base: CodePathInput = { connection: { status: "active", login: "dana", baseUrl: "https://code.example.com", lastValidatedAt: "2026-12-07T11:59:00Z" }, githubRepositories: 1, codeRepositories: 0, codeRepositoriesWithRules: 0, moves: [], now: NOW };

it("leads with the next action and marks it as the current step", () => {
  render(createElement(CodePathRail, { path: buildCodePath(base) }));
  expect(screen.getByText("1 of 4 done")).toBeTruthy();
  const action = screen.getByRole("link", { name: "Start a rehearsal" });
  expect(action.getAttribute("href")).toBe("#move");
  expect(document.querySelector('[aria-current="step"]')?.textContent).toContain("Rehearse a move");
});

it("says plainly when something needs the person, and links deploy rules to Governance", () => {
  render(createElement(CodePathRail, { path: buildCodePath({ ...base, codeRepositories: 1, moves: [{ kind: "code.repo_moved", outcome: "error", summary: "Moved acme/app, but a final step failed", target: "dana/app", at: "2026-12-07T11:50:00Z" }] }) }));
  expect(screen.getByText("Needs you now")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Finish the move" }).getAttribute("href")).toBe("#move");
  expect(screen.getByText("Failed:")).toBeTruthy();
  const hold = buildCodePath({ ...base, codeRepositories: 1 }).steps[3];
  expect(stepHref(hold)).toBe("/control/governance#branch-rules-heading");
});

it("says everything is done when no step is left", () => {
  render(createElement(CodePathRail, { path: buildCodePath({ ...base, codeRepositories: 1, codeRepositoriesWithRules: 1, moves: [{ kind: "code.repo_moved", outcome: "ok", summary: "Moved", target: "dana/app", at: "2026-12-07T11:00:00Z" }, { kind: "code.repo_move_rehearsed", outcome: "ok", summary: "Rehearsed", target: "dana/app-r", at: "2026-12-07T10:00:00Z" }] }) }));
  expect(screen.getByRole("status").textContent).toContain("Every step is done");
});

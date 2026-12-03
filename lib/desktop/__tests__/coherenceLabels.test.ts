/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, expect, it} from "vitest";
import {cleanup, render, screen} from "@testing-library/react";
import {WorkspaceNameFact, modelProviderLabel} from "../../../desktop/src/views/SettingsView";
import {workspaceLabel} from "../../../desktop/src/lib/workspaceLabel";
afterEach(cleanup);

it("labels gateway models by their maker, never the raw provider code", () => {
  expect(modelProviderLabel("vercel_gateway", "anthropic/claude-sonnet-4.5")).toBe("Anthropic · via V19 model gateway");
  expect(modelProviderLabel("vercel_gateway", "service-default")).toBe("V19 model gateway");
  expect(modelProviderLabel("openai", "gpt-5")).toBe("OpenAI GPT");
  expect(modelProviderLabel("some_new_provider", "x")).toBe("some new provider");
});

it("shows one workspace label everywhere and marks a fallback label as not yet named", () => {
  expect(workspaceLabel({workspaceName: "Personal workspace"})).toBe("Personal workspace");
  expect(workspaceLabel({workspaceName: undefined})).toBe("Workspace");
  render(createElement("dl", null, createElement(WorkspaceNameFact, {name: "Personal workspace", named: false, canRename: true})));
  expect(screen.getByText("Personal workspace")).toBeTruthy();
  expect(screen.getByText("(no name saved yet)")).toBeTruthy();
  expect(screen.getByRole("button", {name: "Name this workspace"})).toBeTruthy();
  cleanup();
  render(createElement("dl", null, createElement(WorkspaceNameFact, {name: "Meridian Apps", named: true, canRename: true})));
  expect(screen.queryByText("(no name saved yet)")).toBeNull();
  expect(screen.getByRole("button", {name: "Rename"})).toBeTruthy();
});

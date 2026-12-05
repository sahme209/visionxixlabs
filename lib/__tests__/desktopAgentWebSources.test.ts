/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const opened = vi.hoisted(() => [] as string[]);
vi.mock("../../desktop/src/lib/notifications", () => ({ openExternal: async (url: string) => { opened.push(url); } }));

import { AgentWebSources, isWebResearchAction, webResearchSummary } from "../../desktop/src/components/AgentWebSources";
import { DictationButton } from "../../desktop/src/components/DictationButton";
import { systemDictationHint } from "../../desktop/src/lib/dictation";

afterEach(cleanup);
const search = (id: string, query: string, results: unknown[], status = "executed") => ({ id, toolName: "search_web", status, resultJson: { kind: "web_search", query, results } });
const page = (id: string, url: string, title = "Page") => ({ id, toolName: "read_web_page", status: "executed", resultJson: { kind: "web_page", url, title, text: "…", truncated: false } });

describe("Agent web sources", () => {
  it("collects searches and de-duplicated https sources, and marks pages the Agent read", () => {
    const summary = webResearchSummary([
      search("s1", "node lts", [{ url: "https://nodejs.org/en/about", title: "Node releases", published: "2026-11-30" }, { url: "http://insecure.example/x", title: "Insecure" }, { url: "javascript:alert(1)", title: "Bad" }]),
      search("s2", "node lts schedule", [{ url: "https://nodejs.org/en/about", title: "Duplicate" }, { url: "https://github.com/nodejs/release", title: "Release WG" }]),
      page("p1", "https://nodejs.org/en/about"),
      search("s3", "failed", [], "failed"),
      { id: "o", toolName: "read_github_file", status: "executed", resultJson: {} },
    ]);
    expect(summary.searches).toEqual(["node lts", "node lts schedule"]);
    expect(summary.failed).toBe(1);
    expect(summary.sources).toEqual([
      { title: "Node releases", url: "https://nodejs.org/en/about", host: "nodejs.org", read: true, published: "2026-11-30" },
      { title: "Release WG", url: "https://github.com/nodejs/release", host: "github.com", read: false },
    ]);
    expect(isWebResearchAction({ toolName: "read_web_page" })).toBe(true);
    expect(isWebResearchAction({ toolName: "read_github_file" })).toBe(false);
  });

  it("shows a compact source list and opens links outside the app", () => {
    render(createElement(AgentWebSources, { actions: [search("s1", "node lts", [{ url: "https://nodejs.org/en/about", title: "Node releases" }])] }));
    expect(screen.getByRole("region", { name: "Web sources" }).textContent).toContain("Searched the web · 1 source");
    fireEvent.click(screen.getByRole("link", { name: "Node releases" }));
    expect(opened).toEqual(["https://nodejs.org/en/about"]);
  });

  it("renders nothing without web research", () => {
    const { container } = render(createElement(AgentWebSources, { actions: [{ id: "o", toolName: "list_environments", status: "executed" }] }));
    expect(container.innerHTML).toBe("");
  });
});

describe("Agent mic button", () => {
  it("stays visible without a speech service and points to system dictation", () => {
    const focus = vi.fn();
    render(createElement(DictationButton, { onPhrase: () => undefined, onUseSystemDictation: focus }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    expect(focus).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert").textContent).toMatch(/speak/);
  });

  it("names the right system shortcut", () => {
    expect(systemDictationHint("MacIntel")).toContain("Fn");
    expect(systemDictationHint("Win32")).toContain("Windows key + H");
  });
});

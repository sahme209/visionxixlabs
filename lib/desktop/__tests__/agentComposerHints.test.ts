import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentComposerPlaceholder, matchRepositories } from "../../../desktop/src/lib/agentComposerHints";

const repos = [{ fullName: "acme/web" }, { fullName: "acme/api" }, { fullName: "acme/web-admin" }];

describe("agent composer placeholder", () => {
  it("says what Plan mode does in plain words", () => {
    const text = agentComposerPlaceholder({ pendingProposal: false, mode: "plan", codeComposer: false });
    expect(text).toMatch(/plan it first/);
    expect(text).not.toMatch(/operational outcome/);
  });
  it("keeps the proposal hint first and the other modes", () => {
    expect(agentComposerPlaceholder({ pendingProposal: true, mode: "plan", codeComposer: false })).toMatch(/^Approve or reject/);
    expect(agentComposerPlaceholder({ pendingProposal: false, mode: "build", codeComposer: false })).toBe("Ask anything, or describe what to build…");
    expect(agentComposerPlaceholder({ pendingProposal: false, mode: "engineer", codeComposer: true })).toMatch(/in this file/);
    expect(agentComposerPlaceholder({ pendingProposal: false, mode: "deepops", codeComposer: false })).toMatch(/operational change/);
  });
});

describe("repository search", () => {
  it("shows every repository and no hint with an empty box", () => {
    expect(matchRepositories(repos, "  ", "acme/web")).toEqual({ shown: repos, matches: repos, hint: null });
  });
  it("filters, keeps the current selection, and says how many match", () => {
    const result = matchRepositories(repos, "API", "acme/web");
    expect(result.matches.map(r => r.fullName)).toEqual(["acme/api"]);
    expect(result.shown.map(r => r.fullName)).toEqual(["acme/web", "acme/api"]);
    expect(result.hint).toBe("1 match: acme/api. Press Enter to choose it.");
    expect(matchRepositories(repos, "web", "acme/api").hint).toBe("2 matches. Press Enter for acme/web, or pick one below.");
  });
  it("says when nothing matches or only the selection does", () => {
    expect(matchRepositories(repos, "zzz", "acme/web").hint).toMatch(/No matching/);
    expect(matchRepositories(repos, "api", "acme/api").hint).toBe("Only your selected repository matches.");
  });
});

describe("agent view wiring", () => {
  const source = readFileSync(new URL("../../../desktop/src/views/AgentChatView.tsx", import.meta.url), "utf8");
  it("uses the shared rules and lets Enter pick the first match", () => {
    expect(source).toContain("agentComposerPlaceholder({");
    expect(source).toContain("repositoryMatch.shown.map(");
    expect(source).toMatch(/event\.key !== "Enter"[\s\S]{0,200}repositoryMatch\.matches\[0\]/);
  });
  it("brings the view to the latest turn on Build this plan", () => {
    const build = source.slice(source.indexOf("function buildThisPlan()"), source.indexOf("function buildThisPlan()") + 400);
    expect(build).toContain("followsLatest.current = true");
  });
});

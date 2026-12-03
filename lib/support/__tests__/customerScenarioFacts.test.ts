import { describe, expect, it } from "vitest";
import { answerQuestion, buildIndex } from "../answerKernel";
import { knowledgeEntries } from "../knowledgeBase";
import { forbiddenClaims } from "@/lib/supportAgent/kernel";
import { EARLY_SIGNUP_RULE } from "@/lib/billing/servicePricing";

const index = buildIndex(knowledgeEntries());
const ask = (q: string) => answerQuestion(index, q);
const fact = (id: string) => knowledgeEntries().find((e) => e.id === id)!;

describe("customer-scenario support answers (2026-12-03 rerun)", () => {
  it.each(["Does V19 guard GitHub Copilot?", "does V19 guard copilot", "Can V19 stop GitHub Copilot from deploying?"])("answers %s with the scoped Copilot guard fact", (q) => {
    const a = ask(q);
    expect(a.status).toBe("answered");
    expect(a.answer).toBe(fact("fact-copilot-guard").body);
    expect(a.sources[0]?.href).toBe("/docs/agent-gateway#guard-hook");
  });

  it("states the Copilot guard scope and limits plainly", () => {
    const body = fact("fact-copilot-guard").body;
    expect(body).toContain("vxl guard config --for copilot");
    expect(body).toContain(".github/hooks/v19-guard.json");
    expect(body).toContain("~/.copilot/hooks/v19-guard.json");
    expect(body).toMatch(/Copilot CLI and Copilot agent sessions in VS Code on macOS and Linux/);
    expect(body).toMatch(/does not cover the Copilot cloud agent on github\.com/);
    expect(body).toMatch(/does not run on Windows yet/);
  });

  it("no longer maps copilot to the generic MCP gateway answer", () => {
    expect(fact("fact-agent-gateway").keywords).not.toContain("copilot");
  });

  it.each(["what's your SLA?", "Do you have an SLA?", "What uptime do you guarantee?"])("answers %s without promising uptime or response times", (q) => {
    const a = ask(q);
    expect(a.status).toBe("answered");
    expect(a.answer).toBe(fact("fact-no-uptime-terms").body);
    expect(a.sources[0]?.href).toBe("/trust#security-review");
    expect(forbiddenClaims(a.answer)).toEqual([]);
  });

  it.each(["is V19 free for personal projects?", "Can I use V19 for my side project for free?"])("answers %s from the personal page", (q) => {
    const a = ask(q);
    expect(a.status).toBe("answered");
    expect(a.answer).toBe(fact("fact-personal-free").body);
    expect(a.sources[0]?.href).toBe("/personal");
    expect(a.answer).toContain("no card");
    expect(a.answer).toContain("10 production services free forever");
    expect(a.answer).toContain(EARLY_SIGNUP_RULE.replace(/^Workspaces/, "workspaces").replace(/\.$/, ""));
  });

  it("keeps every new fact free of claims the support agent must never make", () => {
    for (const id of ["fact-copilot-guard", "fact-no-uptime-terms", "fact-personal-free"]) {
      expect(forbiddenClaims(fact(id).body)).toEqual([]);
      expect(forbiddenClaims(fact(id).title)).toEqual([]);
    }
  });
});

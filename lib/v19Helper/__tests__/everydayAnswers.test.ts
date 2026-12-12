import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { buildIndex } from "@/lib/support/answerKernel";
import { knowledgeEntries } from "@/lib/support/knowledgeBase";
import { answerCockpitHelper, answerDesktopHelper } from "../helperServer";
import { docsExcerpts, supportDocsAnswer } from "../docsAnswer";
import { helperIntentAnswer } from "../helperIntents";

const noModel = {} as NodeJS.ProcessEnv;
const noFetch = vi.fn(async () => { throw new Error("no network in this test"); }) as unknown as typeof fetch;
const index = buildIndex(knowledgeEntries());

async function desktop(question: string) {
  const out = await answerDesktopHelper({ question, view: "home", history: [] }, noFetch, noModel);
  if (!out.ok) throw new Error(out.error);
  return out.reply;
}

describe("everyday questions get the right answer without the model", () => {
  // From a 46-question test pass (Dec 12): each of these used to get a neighbouring docs topic.
  const cases: [question: string, intent: string, mustSay: RegExp][] = [
    ["where do I change my password", "password", /Forgot password\?.*expires in an hour/],
    ["how do I turn on two factor", "two_step", /Security → Two-step sign-in/],
    ["can I use an authenticator app?", "two_step", /authenticator app/],
    ["how do i delete my account", "delete_account", /Delete my account.*7 days/],
    ["how do I delete this workspace", "delete_workspace", /Delete this workspace.*7 days/],
    ["how do i cancel my plan", "cancel_plan", /Secure billing portal/],
    ["how do i set up sso", "sso", /OIDC or SAML/],
    ["can we use Okta?", "sso", /Okta/],
    ["how do I add a secret", "secrets", /numbered version/],
    ["how do I add a feature flag", "flags", /Changes → Flags/],
    ["how do i run tests on v19 runner", "runner", /\.v19\/ci\.json/],
    ["how do I add a custom domain", "custom_domain", /A record/],
    ["how do i add my own anthropic key", "byok", /Bring your own key.*\$50/],
    ["how do i update the desktop app", "desktop_update", /Update and restart/],
    ["how do i book a deploy slot", "deploy_slot", /Deployments → Calendar/],
    ["who can approve", "who_approves", /Nobody can approve their own request/],
    ["my deploy failed what do i do", "deploy_failed", /Deployments → Runs/],
    ["why is my deploy stuck", "deploy_failed", /Deployments → Runs/],
    ["how do i get an api key", "api_key", /New key.*7 to 90 days/],
    ["what is the agent gateway", "agent_gateway", /MCP server/],
    ["can v19 govern claude code?", "agent_gateway", /Claude Code/],
    ["how do i see dora metrics", "insights", /Insights/],
    ["how do I host my app on V19", "host_app", /New app/],
    ["how do I use the agent", "agent", /Agent tab/],
  ];
  it.each(cases)("%s", async (question, intent, mustSay) => {
    expect(helperIntentAnswer(question, "desktop")?.id).toBe(intent);
    expect((await desktop(question)).answer).toMatch(mustSay);
  });

  it("says where an answer lives when it's only in the cockpit, and opens it there", async () => {
    expect((await desktop("how do i delete my account")).answer).toMatch(/in the cockpit/);
    const out = await answerCockpitHelper({ question: "how do i delete my account", path: "/control", history: [] }, noFetch, noModel);
    expect(out.ok && out.reply.open?.id).toBe("/control/settings");
    expect(out.ok && out.reply.answer).not.toMatch(/in the cockpit in your browser/);
  });

  it("doesn't mistake neighbouring questions for these", () => {
    expect(helperIntentAnswer("how do I remove someone from the workspace", "desktop")?.id).not.toBe("delete_workspace");
    expect(helperIntentAnswer("what is the V19 agent?", "desktop")?.id).toBe("agent");
    expect(helperIntentAnswer("how do I roll back production", "desktop")?.id).toBe("rollback");
  });

  it("\"explain this page\" is a page question", async () => {
    expect((await desktop("can you explain this page")).answer).toMatch(/^Home is where you start/);
  });
});

describe("docs excerpts stay on topic", () => {
  it("leaves out an excerpt that carries little of the question", () => {
    // "the app is slow" used to be answered with an unrelated On-call sentence.
    for (const e of docsExcerpts(index, "how do I add a custom domain to the deploy calendar for kubernetes canary")) {
      expect(e.text.length).toBeGreaterThan(0);
    }
    expect(docsExcerpts(index, "zebra quokka marmalade")).toEqual([]);
  });

  it("never answers with a code sample or a settings line", async () => {
    const answer = (await desktop("how do I connect slack")).answer;
    expect(answer).not.toMatch(/[{}`]|SLACK_CLIENT_ID=/);
  });
});

describe("V19 Support answers how-to questions the same way", () => {
  it("uses the plain-words answer for an everyday question", () => {
    const a = supportDocsAnswer(index, "How do I turn on two-factor authentication for my account?");
    expect(a.answered).toBe(true);
    expect(a.answer).toMatch(/Two-step sign-in/);
    expect(a.sources[0].href).toBe("/docs/settings#security");
  });

  it("answers from the docs in a few sentences, never a whole entry", () => {
    const longest = Math.max(...knowledgeEntries().map(e => e.body.length));
    const a = supportDocsAnswer(index, "How do change windows and freezes work?");
    expect(a.answered).toBe(true);
    expect(a.answer.length).toBeLessThanOrEqual(480);
    expect(a.answer.length).toBeLessThan(longest);
  });

  it("isn't answered when the docs don't cover it, so Support asks for detail", () => {
    expect(supportDocsAnswer(index, "zebra quokka marmalade").answered).toBe(false);
  });
});

describe("round 3 gaps get their own answers", () => {
  const cases: [string, string, RegExp][] = [
    ["what is reach", "reach", /What this touches/],
    ["which models can the agent use", "agent_models", /Approved model routing/],
    ["what did the agent do", "agent_activity", /Audit & security/],
    ["the app is really slow", "app_slow", /\/status/],
    ["how do i connect jira", "jira", /Integrations → Jira/],
    ["how do i deploy to aws", "aws", /role ARN/],
  ];
  for (const [q, id, say] of cases) {
    it(q, () => {
      for (const surface of ["desktop", "cockpit"] as const) {
        const a = helperIntentAnswer(q, surface);
        expect(a?.id).toBe(id);
        expect(a?.answer).toMatch(say);
      }
    });
  }
});

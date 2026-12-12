import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { buildIndex } from "@/lib/support/answerKernel";
import { knowledgeEntries } from "@/lib/support/knowledgeBase";
import { answerCockpitHelper, answerDesktopHelper } from "../helperServer";
import { buildHelperPrompt, helperStarters } from "../helperKernel";
import { docsExcerpts, splitSentences } from "../docsAnswer";
import { helperIntentAnswer, helperIntentOpenIds } from "../helperIntents";
import { DESKTOP_HELPER_PAGES } from "../desktopHelperPages";
import { COCKPIT_HELPER_PAGES } from "../cockpitHelperPages";

const noModel = {} as NodeJS.ProcessEnv;
const noFetch = vi.fn(async () => { throw new Error("no network in this test"); }) as unknown as typeof fetch;
const ask = async (question: string, view = "home") => {
  const out = await answerDesktopHelper({ question, view, history: [] }, noFetch, noModel);
  if (!out.ok) throw new Error(out.error);
  return out;
};
const longestBody = Math.max(...knowledgeEntries().map(e => e.body.length));

describe("V19 AI answers the question asked (no model reachable)", () => {
  // Real questions from the desktop re-test: each answer must be short, on topic, and never a pasted docs entry.
  const cases: [question: string, view: string, mustSay: RegExp][] = [
    ["How do I get something approved and shipped?", "home", /Deployments → Deploy.*approv/i],
    ["What should I set up first?", "home", /Settings → Integrations.*Settings → Environments.*Deployments → Deploy/],
    ["How do I add a teammate?", "settings", /Settings → Permissions.*Send invitation/],
    ["how do i roll back a deploy", "deployment-requests", /last good version.*Prepare rollback/],
    ["Where do I find the audit log?", "changes", /Audit & Security/],
    ["Does V19 work on Windows?", "home", /Microsoft Store/],
    ["How do I connect GitHub?", "repository-workspace", /Settings → Integrations.*GitHub App/],
    ["What is the Agent?", "agent", /Agent tab.*approv/i],
    ["What needs my attention on Tickets?", "tickets", /Needs you/],
    ["What can I do on Deployments?", "deployment-requests", /^On Deployments you can plan releases/],
  ];
  for (const [question, view, mustSay] of cases) {
    it(`answers "${question}" directly`, async () => {
      const out = await ask(question, view);
      expect(out.source).toBe("docs");
      expect(out.reply.answer).toMatch(mustSay);
      expect(out.reply.answer.length).toBeLessThanOrEqual(480);
      // Never a whole docs entry pasted back.
      for (const entry of knowledgeEntries()) if (entry.body.length > 300) expect(out.reply.answer).not.toBe(entry.body);
    });
  }

  it("answers every starter question it offers, on every desktop page", async () => {
    for (const page of DESKTOP_HELPER_PAGES) {
      for (const q of helperStarters(page)) {
        const out = await ask(q, page.id);
        expect(out.reply.answer, `${page.id}: ${q}`).not.toMatch(/I'm not sure about that one/);
        expect(out.reply.answer.length).toBeLessThan(longestBody);
      }
    }
  });

  it("answers \"What can I do here?\" on cockpit pages from what the page is for", async () => {
    const out = await answerCockpitHelper({ question: "What can I do here?", path: "/control/watch", history: [] }, noFetch, noModel);
    expect(out.ok && out.reply.answer).toMatch(/^On Watch you can watch release health/);
  });

  it("says plainly when the docs don't cover it, instead of answering something else", async () => {
    const out = await ask("what's the weather in Paris");
    expect(out.reply.answer).toMatch(/I'm not sure about that one, and I'd rather not guess/);
  });

  it("keeps the fixed answer for a pasted secret and never sends it to a model", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}"));
    const out = await answerDesktopHelper({ question: "here is my key sk-ant-abc123456789012345678901234567890", view: "home", history: [] }, fetchImpl as unknown as typeof fetch, { V19_AI_URL: "https://ai.example.test" } as unknown as NodeJS.ProcessEnv);
    expect(out.ok && out.reply.answer).toMatch(/rotate it/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("offers to open the page the answer names", async () => {
    const out = await ask("How do I connect GitHub?");
    expect(out.reply.open?.id).toBe("settings");
  });
});

describe("V19 AI's model answers from the docs, in its own words", () => {
  it("sends the docs sentences about the question to V19's own model and asks it not to paste them", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"answer":"Use Deployments → Deploy.","open":null,"agentTask":null}' } }] })));
    const out = await answerDesktopHelper({ question: "how do i roll back a deploy", view: "deployment-requests", history: [] }, fetchImpl as unknown as typeof fetch, { V19_AI_URL: "https://ai.example.test" } as unknown as NodeJS.ProcessEnv);
    expect(out).toMatchObject({ ok: true, source: "v19_ai" });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.messages[0].content).toMatch(/own words/);
    expect(body.messages[0].content).toMatch(/never paste it back/);
    expect(body.messages[1].content).toMatch(/From the V19 docs:\n- .*Prepare rollback/);
  });

  it("puts at most three short excerpts in the prompt", () => {
    const docs = docsExcerpts(buildIndex(knowledgeEntries()), "How do I invite a teammate and set their role?");
    expect(docs.length).toBeGreaterThan(0);
    expect(docs.length).toBeLessThanOrEqual(3);
    for (const d of docs) expect(d.text.length).toBeLessThanOrEqual(480);
    const prompt = buildHelperPrompt({ surface: "desktop", page: DESKTOP_HELPER_PAGES[0], pages: DESKTOP_HELPER_PAGES, question: "q", docs });
    expect(prompt.user).toContain("From the V19 docs:");
  });

  it("never grounds an answer in release notes", () => {
    const docs = docsExcerpts(buildIndex(knowledgeEntries()), "What shipped in the latest desktop release?");
    for (const d of docs) expect(d.href).not.toMatch(/^\/docs\/whats-new/);
  });
});

describe("plain-words answers", () => {
  it("only open pages that exist on that surface", () => {
    const desktop = new Set(DESKTOP_HELPER_PAGES.map(p => p.id));
    const cockpit = new Set(COCKPIT_HELPER_PAGES.map(p => p.id));
    for (const id of helperIntentOpenIds("desktop")) expect(desktop.has(id), id).toBe(true);
    for (const id of helperIntentOpenIds("cockpit")) expect(cockpit.has(id), id).toBe(true);
  });

  it("link docs pages that exist in the knowledge base", () => {
    const hrefs = new Set(knowledgeEntries().map(e => e.href));
    for (const q of ["What should I set up first?", "how do I ship", "roll back", "add a teammate", "audit log", "does it run on linux", "connect github", "what is the agent", "what needs my attention", "are you a bot"]) {
      const a = helperIntentAnswer(q, "desktop");
      expect(a, q).not.toBeNull();
      expect(hrefs.has(a!.href), a!.href).toBe(true);
    }
  });

  it("don't claim certifications or say the helper did something", () => {
    for (const q of ["What should I set up first?", "how do I ship", "roll back", "are you a bot"]) {
      for (const surface of ["desktop", "cockpit"] as const) {
        const a = helperIntentAnswer(q, surface)!.answer;
        expect(a).not.toMatch(/SOC ?2|HIPAA|ISO ?27001|\bI (approved|deployed|merged)\b/);
      }
    }
  });

  it("splits sentences without breaking on version numbers", () => {
    expect(splitSentences("Install 0.1.43 first. Then sign in.")).toEqual(["Install 0.1.43 first.", "Then sign in."]);
  });
});

import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { answerCockpitHelper, answerDesktopHelper } from "../helperServer";
import { buildHelperPrompt } from "../helperKernel";
import {
  afterHandingToAgent, afterOpening, agentTaskFor, handOffReply, helperWelcome, notSortedReply, readFeeling, sortedReply, wantsCheckIn, warmAnswer,
} from "../helperVoice";
import { DESKTOP_HELPER_PAGES } from "../desktopHelperPages";

const noModel = {} as NodeJS.ProcessEnv;
const noFetch = vi.fn(async () => { throw new Error("no network in this test"); }) as unknown as typeof fetch;
const ask = async (question: string, view = "home") => {
  const out = await answerDesktopHelper({ question, view, history: [] }, noFetch, noModel);
  if (!out.ok) throw new Error(out.error);
  return out.reply;
};
const home = DESKTOP_HELPER_PAGES.find(p => p.id === "home")!;
const DID_IT = /\bI(?:'ve| have)? (?:just )?(?:approved|deployed|merged|deleted|rolled back|changed|updated|created|saved)\b/i;

describe("V19 AI talks like someone taking care of it", () => {
  it("acknowledges, answers, and offers the next step it can take", async () => {
    const reply = await ask("How do I get something approved and shipped?");
    expect(reply.answer).toMatch(/^(Sure|Happy to help)/);
    expect(reply.answer).toMatch(/Deployments → Deploy/);
    expect(reply.answer).toMatch(/I can open Deployments for you now\.$/);
    expect(reply.open?.id).toBe("deployment-requests");
  });

  it("says sorry first when the person is stuck, and stays with them", async () => {
    const reply = await ask("GitHub connection isn't working", "settings");
    expect(reply.answer).toMatch(/^Sorry/);
    expect(reply.answer).toMatch(/Settings → Integrations/);
    expect(reply.answer).toMatch(/Tell me how it goes/);
  });

  it("answers hello and thanks like a person, saying it is an AI", async () => {
    expect((await ask("hi")).answer).toMatch(/^Hi! I'm V19 AI, an AI assistant/);
    expect((await ask("thanks!")).answer).toMatch(/^You're welcome/);
  });

  it("doesn't refuse an action like the public site: it writes it up for the Agent", async () => {
    const reply = await ask("Can you deploy main to staging?", "deployment-requests");
    expect(reply.answer).toMatch(/^I can't do that myself, but I can get it moving/);
    expect(reply.answer).toMatch(/asks for approval/);
    expect(reply.answer).not.toMatch(/public site/);
    expect(reply.agentTask).toBe("Deploy main to staging");
    const cockpit = await answerCockpitHelper({ question: "Please roll back production", path: "/control", history: [] }, noFetch, noModel);
    expect(cockpit.ok && cockpit.reply.answer).toMatch(/Open in the desktop Agent/);
  });

  it("is honest when it doesn't know, and asks for more instead of guessing", async () => {
    const reply = await ask("what's the weather in Paris");
    expect(reply.answer).toMatch(/I'm not sure about that one, and I'd rather not guess\. Tell me a bit more/);
    expect(wantsCheckIn("what's the weather in Paris", reply)).toBe(false);
  });

  it("never says it did something it didn't, in any reply it writes itself", async () => {
    const questions = ["hi", "How do I add a teammate?", "my deploy failed", "Can you deploy main to staging?", "Where do I find the audit log?"];
    for (const q of questions) expect((await ask(q)).answer, q).not.toMatch(DID_IT);
    for (const text of [sortedReply(), notSortedReply("x", "desktop").answer, helperWelcome(home, "desktop"), helperWelcome(home, "cockpit")]) expect(text).not.toMatch(DID_IT);
  });
});

describe("follow-through and checking it's sorted", () => {
  it("says what the panel just did, and only that", () => {
    expect(afterOpening({ id: "settings", label: "Settings" })).toBe("Done, you're on Settings now. Tell me if anything here isn't clear and I'll take you through it.");
    expect(afterHandingToAgent("desktop", "box")).toMatch(/^Done, it's in the Agent box\. Read it and press Send/);
    expect(afterHandingToAgent("cockpit", "link")).toMatch(/Nothing runs until you press Send/);
    expect(afterHandingToAgent("cockpit", "copied")).toMatch(/^Copied\./);
  });

  it("asks \"Did that sort it?\" only after a real answer", () => {
    expect(wantsCheckIn("How do I add a teammate?", { answer: "Open Settings → Permissions." })).toBe(true);
    expect(wantsCheckIn("hi", { answer: "Hi!" })).toBe(false);
    expect(wantsCheckIn("thank you", { answer: "You're welcome." })).toBe(false);
    expect(wantsCheckIn("deploy main", { answer: "…", agentTask: "Deploy main" })).toBe(false);
  });

  it("\"Not yet\" says sorry, asks what happened and offers the Agent for the original ask", () => {
    const reply = notSortedReply("How do I connect GitHub?", "desktop");
    expect(reply.answer).toMatch(/^Sorry it's not sorted yet\. What happened when you tried\?/);
    expect(reply.agentTask).toBe("How do I connect GitHub?");
    expect(notSortedReply("", "cockpit").agentTask).toBeUndefined();
  });
});

describe("reading what the person needs", () => {
  it.each([
    ["hello", "greeting"], ["Hey there!", "greeting"], ["thanks", "thanks"], ["that worked, thank you", "thanks"],
    ["my deploy keeps failing", "stuck"], ["I can't see my repo", "stuck"], ["Can you deploy main to staging?", "doing"],
    ["please invite dana@example.com", "doing"], ["How do I add an environment?", "how"], ["Where is the audit log?", "where"],
    ["What is Live truth?", "other"],
  ])("%s → %s", (q, feeling) => expect(readFeeling(q)).toBe(feeling));

  it("turns a request into a clean task for the Agent, and leaves questions alone", () => {
    expect(agentTaskFor("Could you please set up a staging environment?")).toBe("Set up a staging environment");
    expect(agentTaskFor("How do I set up staging?")).toBeUndefined();
  });

  it("keeps the wrap short: one opener, the answer, one next step", () => {
    const text = warmAnswer("How do I add a teammate?", "Open Settings → Permissions.", { open: { id: "settings", label: "Settings" } }, home, "desktop");
    expect(text).toMatch(/^(Sure, here's how\.|Happy to help with that\.|Sure, let's do it\.) Open Settings → Permissions\. I can open Settings for you now\.$/);
    expect(warmAnswer("What is Live truth?", "Live truth compares…", {}, home, "desktop")).toBe("Live truth compares…");
  });

  it("hands workspace records to the Agent instead of the public-site refusal", () => {
    const reply = handOffReply("Who approved my last deploy?", "records", "desktop");
    expect(reply.answer).toMatch(/the Agent can look that up for you/);
    expect(reply.agentTask).toBe("Who approved my last deploy");
  });
});

describe("V19's own model is asked to talk the same way", () => {
  it("prompt asks for a colleague taking care of it, still an AI, never claiming actions", () => {
    const { system } = buildHelperPrompt({ surface: "desktop", page: home, pages: DESKTOP_HELPER_PAGES, question: "x" });
    expect(system).toMatch(/capable colleague who is taking care of it/);
    expect(system).toMatch(/You are an AI/);
    expect(system).toMatch(/Never say you did/);
  });
});

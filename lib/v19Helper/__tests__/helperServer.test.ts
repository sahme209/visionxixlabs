import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { answerCockpitHelper, answerDesktopHelper, helperRateLimited, readDesktopHelperBody, readHelperBody } from "../helperServer";
import { cockpitHelperPage } from "../cockpitHelperPages";

const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

describe("cockpit V19 AI helper", () => {
  it("knows the current cockpit page from the path", () => {
    expect(cockpitHelperPage("/control/governance/rules").label).toBe("Governance");
    expect(cockpitHelperPage("/control").label).toBe("Overview");
  });

  it("answers with V19's own model when V19_AI_URL is set, and sends model v19-ai there", async () => {
    const fetchImpl = vi.fn(async () => reply('{"answer":"Approvals live in Governance.","open":"/control/governance","agentTask":null}'));
    const out = await answerCockpitHelper({ question: "Where are approvals?", path: "/control/runs", history: [] }, fetchImpl as unknown as typeof fetch, { V19_AI_URL: "https://ai.example.test/" } as unknown as NodeJS.ProcessEnv);
    expect(out).toMatchObject({ ok: true, source: "v19_ai", reply: { open: { id: "/control/governance" } } });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ai.example.test/v1/chat/completions");
    expect(JSON.parse(String(init.body)).model).toBe("v19-ai");
  });

  it("falls back to the docs, never another AI service, when the model is not configured or fails", async () => {
    const none = vi.fn();
    const out = await answerCockpitHelper({ question: "How do I approve a deployment?", path: "/control", history: [] }, none as unknown as typeof fetch, {} as unknown as NodeJS.ProcessEnv);
    expect(none).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true, source: "docs" });
    const failing = vi.fn(async () => new Response("down", { status: 502 }));
    const out2 = await answerCockpitHelper({ question: "How do I approve a deployment?", path: "/control", history: [] }, failing as unknown as typeof fetch, { V19_AI_URL: "https://ai.example.test" } as unknown as NodeJS.ProcessEnv);
    expect(out2).toMatchObject({ ok: true, source: "docs" });
  });

  it("refuses empty questions and malformed bodies", async () => {
    expect(await answerCockpitHelper({ question: " ", path: "/control", history: [] }, vi.fn() as unknown as typeof fetch, {} as unknown as NodeJS.ProcessEnv)).toMatchObject({ ok: false, status: 400 });
    expect(readHelperBody({ question: "x", path: "https://evil" })).toBeNull();
    expect(readHelperBody({ question: "x", path: "/control", history: [{ role: "system", text: "y" }, { role: "you", text: "z" }] })?.history).toEqual([{ role: "you", text: "z" }]);
    expect(readHelperBody({ question: "x", path: "/control", onScreen: ["Needs you", 5] })?.onScreen).toEqual(["Needs you"]);
  });

  it("limits each person to 20 questions a minute", () => {
    const now = 1_000_000;
    for (let i = 0; i < 20; i++) expect(helperRateLimited("u-limit", now)).toBe(false);
    expect(helperRateLimited("u-limit", now)).toBe(true);
    expect(helperRateLimited("u-limit", now + 61_000)).toBe(false);
  });
});

describe("desktop V19 AI helper before V19 AI is on the device", () => {
  it("answers from the docs on first open, with no model anywhere and no other AI service", async () => {
    const none = vi.fn();
    const out = await answerDesktopHelper({ question: "How do I approve a deployment?", view: "deployment-requests", history: [] }, none as unknown as typeof fetch, {} as unknown as NodeJS.ProcessEnv);
    expect(none).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true, source: "docs" });
  });

  it("uses V19's own server model with desktop pages, and only offers listed desktop pages", async () => {
    const fetchImpl = vi.fn(async () => reply('{"answer":"Open Deployments.","open":"deployment-requests","agentTask":null}'));
    const out = await answerDesktopHelper({ question: "Where do I deploy?", view: "agent", history: [] }, fetchImpl as unknown as typeof fetch, { V19_AI_URL: "https://ai.example.test" } as unknown as NodeJS.ProcessEnv);
    expect(out).toMatchObject({ ok: true, source: "v19_ai", reply: { open: { id: "deployment-requests", label: "Deployments" } } });
    const prompt = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)).messages[0].content as string;
    expect(prompt).toContain("the V19 desktop app");
    const bad = vi.fn(async () => reply('{"answer":"Go.","open":"/control/governance","agentTask":null}'));
    const out2 = await answerDesktopHelper({ question: "Where?", view: "agent", history: [] }, bad as unknown as typeof fetch, { V19_AI_URL: "https://ai.example.test" } as unknown as NodeJS.ProcessEnv);
    expect(out2.ok && out2.reply.open).toBeFalsy();
  });

  it("reads only a plain view id from the desktop", () => {
    expect(readDesktopHelperBody({ question: "x", view: "deployment-requests", onScreen: ["Runs"] })).toMatchObject({ view: "deployment-requests", onScreen: ["Runs"] });
    expect(readDesktopHelperBody({ question: "x", view: "../admin" })).toBeNull();
    expect(readDesktopHelperBody({ question: 5, view: "agent" })).toBeNull();
  });
});


/**
 * Server side of the V19 AI helper (cockpit, and the desktop app until V19 AI is on the device). $0 per question:
 * 1. V19's own model on V19's own server (V19_AI_URL, else V19_SUPPORT_AI_URL; OpenAI-compatible, model `v19-ai`).
 * 2. If that isn't configured or doesn't answer, the docs answer from the public knowledge base
 *    (no model at all), labelled as such. Never a paid third-party AI service.
 */
import "server-only";
import { V19_AI_MODEL_ID } from "@/lib/ai/v19ai/v19AiModelSlot";
import { safeForModel } from "@/lib/ai/modelInput";
import { answerQuestion, buildIndex, guard, type AnswerIndex } from "@/lib/support/answerKernel";
import { knowledgeEntries } from "@/lib/support/knowledgeBase";
import { buildHelperPrompt, helperPageFor, helperQuestionError, parseHelperReply, readOnScreen, type HelperPage, type HelperReply, type HelperSurface, type HelperTurn } from "./helperKernel";
import { COCKPIT_HELPER_PAGES, cockpitHelperPage } from "./cockpitHelperPages";
import { DESKTOP_HELPER_PAGES } from "./desktopHelperPages";
import { composeDocsAnswer, docsExcerpts, type DocsExcerpt } from "./docsAnswer";
import { agentTaskFor, handOffReply, notSureReply, smallTalkReply, warmAnswer } from "./helperVoice";

export type ServerHelperAnswer =
  | { ok: true; source: "v19_ai" | "docs"; reply: HelperReply; sources?: { title: string; href: string }[] }
  | { ok: false; error: string; status: number };

let docsIndex: AnswerIndex | null = null;
const recent = new Map<string, number[]>();
const PER_MINUTE = 20;

/** At most 20 questions a minute per person (in memory, per server instance). */
export function helperRateLimited(userId: string, now = Date.now()): boolean {
  const times = (recent.get(userId) ?? []).filter(t => now - t < 60_000);
  if (times.length >= PER_MINUTE) { recent.set(userId, times); return true; }
  times.push(now);
  recent.set(userId, times);
  return false;
}

export function readHelperBody(body: unknown): { question: string; path: string; history: HelperTurn[]; onScreen: string[] } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.question !== "string" || typeof b.path !== "string" || !b.path.startsWith("/")) return null;
  const history = Array.isArray(b.history) ? b.history.slice(-4).flatMap((t): HelperTurn[] => {
    if (!t || typeof t !== "object") return [];
    const r = t as Record<string, unknown>;
    return (r.role === "you" || r.role === "helper") && typeof r.text === "string" ? [{ role: r.role, text: r.text.slice(0, 600) }] : [];
  }) : [];
  return { question: b.question, path: b.path.slice(0, 200), history, onScreen: readOnScreen(b.onScreen) };
}

/** The desktop app's request: the view id instead of a path. */
export function readDesktopHelperBody(body: unknown): { question: string; view: string; history: HelperTurn[]; onScreen: string[]; docsOnly: boolean } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const view = (body as Record<string, unknown>).view;
  if (typeof view !== "string" || !/^[a-z0-9-]{1,60}$/.test(view)) return null;
  const rest = readHelperBody({ ...(body as Record<string, unknown>), path: "/" });
  return rest ? { question: rest.question, view, history: rest.history, onScreen: rest.onScreen, docsOnly: (body as Record<string, unknown>).mode === "docs" } : null;
}

export function answerCockpitHelper(input: { question: string; path: string; history: HelperTurn[]; onScreen?: string[] }, fetchImpl: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<ServerHelperAnswer> {
  return answerHelperOnServer({ ...input, surface: "cockpit", page: cockpitHelperPage(input.path), pages: COCKPIT_HELPER_PAGES }, fetchImpl, env);
}

/** Desktop app without V19 AI on the device yet: same $0 server path, desktop pages. */
export function answerDesktopHelper(input: { question: string; view: string; history: HelperTurn[]; onScreen?: string[] }, fetchImpl: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<ServerHelperAnswer> {
  return answerHelperOnServer({ ...input, surface: "desktop", page: helperPageFor(input.view, DESKTOP_HELPER_PAGES), pages: DESKTOP_HELPER_PAGES }, fetchImpl, env);
}

async function answerHelperOnServer(input: { surface: HelperSurface; page: HelperPage; pages: readonly HelperPage[]; question: string; history: HelperTurn[]; onScreen?: string[] }, fetchImpl: typeof fetch, env: NodeJS.ProcessEnv): Promise<ServerHelperAnswer> {
  const invalid = helperQuestionError(input.question);
  if (invalid) return { ok: false, error: invalid, status: 400 };
  const { page, pages, surface } = input;
  // Hello and thank you get a person's reply, with no lookup and no model.
  const small = smallTalkReply(input.question, page, surface);
  if (small) return { ok: true, source: "docs", reply: { answer: small } };
  // The few docs sentences that are about this question: facts for the model, or the answer itself.
  const guarded = guard(input.question);
  // A pasted secret never goes to any model.
  if (guarded?.kind === "secret_pasted") return guardedAnswer(input.question);
  const excerpts = guarded ? [] : docsExcerpts(helperDocsIndex(), input.question, { page, surface });
  const base = (env.V19_AI_URL ?? env.V19_SUPPORT_AI_URL)?.trim().replace(/\/$/, "");
  if (base && /^https?:\/\//.test(base)) {
    const prompt = buildHelperPrompt({ surface, page, pages, question: input.question, history: input.history, onScreen: input.onScreen, docs: excerpts });
    const key = env.V19_AI_KEY ?? env.V19_SUPPORT_AI_KEY;
    try {
      const res = await fetchImpl(`${base}/v1/chat/completions`, {
        method: "POST", signal: AbortSignal.timeout(25_000),
        headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model: env.V19_AI_MODEL || V19_AI_MODEL_ID, temperature: 0.2, max_tokens: 500, response_format: { type: "json_object" },
          messages: [{ role: "system", content: safeForModel(prompt.system) }, { role: "user", content: safeForModel(prompt.user) }] }),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
        const content = data.choices?.[0]?.message?.content;
        if (typeof content === "string") {
          const parsed = parseHelperReply(content, pages);
          if (parsed.ok) return { ok: true, source: "v19_ai", reply: parsed.reply, sources: sourcesOf(excerpts) };
        }
      }
    } catch { /* fall through to the docs answer */ }
  }
  if (guarded) {
    const reply = handOffReply(input.question, guarded.kind === "action_request" ? "action" : "records", surface);
    return { ok: true, source: "docs", reply, sources: sourcesOfGuard(input.question) };
  }
  const composed = composeDocsAnswer(input.question, page, excerpts, surface);
  const open = composed?.open ? pages.find(p => p.id === composed.open) : undefined;
  const agentTask = agentTaskFor(input.question);
  const reply: HelperReply = { ...(open ? { open } : {}), ...(agentTask ? { agentTask } : {}), answer: "" };
  reply.answer = composed ? warmAnswer(input.question, composed.answer, reply, page, surface) : notSureReply(input.question, surface);
  return {
    ok: true, source: "docs", reply,
    sources: composed ? sourcesOf(composed.fromIntent ? excerpts.slice(0, 1) : excerpts) : [{ title: "Documentation", href: "/docs" }],
  };
}

/** The support assistant's fixed answer for questions it must not answer from the docs (secrets, one workspace's records, actions). */
function guardedAnswer(question: string): ServerHelperAnswer {
  const a = answerQuestion(helperDocsIndex(), question);
  return { ok: true, source: "docs", reply: { answer: a.answer }, sources: a.sources.slice(0, 3).map(s => ({ title: s.title, href: s.href })) };
}

function sourcesOfGuard(question: string): { title: string; href: string }[] {
  return answerQuestion(helperDocsIndex(), question).sources.slice(0, 1).map(s => ({ title: s.title, href: s.href }));
}

function helperDocsIndex(): AnswerIndex {
  docsIndex ??= buildIndex(knowledgeEntries());
  return docsIndex;
}

function sourcesOf(excerpts: readonly DocsExcerpt[]): { title: string; href: string }[] {
  return excerpts.slice(0, 3).map(e => ({ title: e.title, href: e.href }));
}

/** Docs sentences for a question, so V19 AI on the device can answer from them in its own words. */
export function helperDocsForQuestion(question: string, page: HelperPage): DocsExcerpt[] {
  if (helperQuestionError(question) || guard(question)) return [];
  return docsExcerpts(helperDocsIndex(), question, { page, surface: "desktop" });
}

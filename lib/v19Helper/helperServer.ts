/**
 * Server side of the V19 AI helper (cockpit, and the desktop app until V19 AI is on the device). $0 per question:
 * 1. V19's own model on V19's own server (V19_AI_URL, else V19_SUPPORT_AI_URL; OpenAI-compatible, model `v19-ai`).
 * 2. If that isn't configured or doesn't answer, the docs answer from the public knowledge base
 *    (no model at all), labelled as such. Never a paid third-party AI service.
 */
import "server-only";
import { V19_AI_MODEL_ID } from "@/lib/ai/v19ai/v19AiModelSlot";
import { answerQuestion, buildIndex, type AnswerIndex } from "@/lib/support/answerKernel";
import { knowledgeEntries } from "@/lib/support/knowledgeBase";
import { buildHelperPrompt, helperPageFor, helperQuestionError, parseHelperReply, readOnScreen, type HelperPage, type HelperReply, type HelperSurface, type HelperTurn } from "./helperKernel";
import { COCKPIT_HELPER_PAGES, cockpitHelperPage } from "./cockpitHelperPages";
import { DESKTOP_HELPER_PAGES } from "./desktopHelperPages";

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
export function readDesktopHelperBody(body: unknown): { question: string; view: string; history: HelperTurn[]; onScreen: string[] } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const view = (body as Record<string, unknown>).view;
  if (typeof view !== "string" || !/^[a-z0-9-]{1,60}$/.test(view)) return null;
  const rest = readHelperBody({ ...(body as Record<string, unknown>), path: "/" });
  return rest ? { question: rest.question, view, history: rest.history, onScreen: rest.onScreen } : null;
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
  const base = (env.V19_AI_URL ?? env.V19_SUPPORT_AI_URL)?.trim().replace(/\/$/, "");
  if (base && /^https?:\/\//.test(base)) {
    const prompt = buildHelperPrompt({ surface, page, pages, question: input.question, history: input.history, onScreen: input.onScreen });
    const key = env.V19_AI_KEY ?? env.V19_SUPPORT_AI_KEY;
    try {
      const res = await fetchImpl(`${base}/v1/chat/completions`, {
        method: "POST", signal: AbortSignal.timeout(25_000),
        headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model: env.V19_AI_MODEL || V19_AI_MODEL_ID, temperature: 0.2, max_tokens: 500, response_format: { type: "json_object" },
          messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }] }),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
        const content = data.choices?.[0]?.message?.content;
        if (typeof content === "string") {
          const parsed = parseHelperReply(content, pages);
          if (parsed.ok) return { ok: true, source: "v19_ai", reply: parsed.reply };
        }
      }
    } catch { /* fall through to the docs answer */ }
  }
  docsIndex ??= buildIndex(knowledgeEntries());
  const a = answerQuestion(docsIndex, input.question);
  return {
    ok: true, source: "docs",
    reply: { answer: a.status === "answered" ? a.answer : surface === "desktop"
      ? "I couldn't find that in the docs. Try Documentation, or set up V19 AI on this device for fuller answers."
      : "I couldn't find that in the docs. Try Help, or ask the V19 AI helper in the desktop app, which runs V19's own model on your computer." },
    sources: a.sources.slice(0, 3).map(s => ({ title: s.title, href: s.href })),
  };
}

/**
 * Records every run of a scheduled background job so the founder Engine page can show, from the
 * database rather than one server's memory, what ran, how long it took, what failed and what is
 * late. Wrap a cron route's GET: `export const GET = withEngineRun("/api/cron/x", handler)`.
 *
 * Hard rules:
 *   - Recording never changes the response and never blocks it for long: each write is
 *     best-effort and capped at 1.5 s.
 *   - Only runs the scheduler is allowed to start are recorded: /api/cron/* is already guarded
 *     by proxy.ts; any other path must carry the CRON_SECRET bearer.
 *   - A thrown handler is recorded as failed and rethrown unchanged.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { cronBearerMatches } from "@/lib/cron/cronAuth";
import { IDLE_NOTE_PREFIX } from "./engineStatus";

const WRITE_TIMEOUT_MS = 1_500;
const NOTE_MAX = 300;
const BODY_MAX = 256 * 1024;
export const ENGINE_RUN_RETENTION_MS = 14 * 24 * 60 * 60_000;

/** Runs a best-effort write: never throws (not even synchronously), never waits past the cap. */
function capped<T>(work: () => Promise<T>): Promise<T | null> {
  let running: Promise<T | null>;
  try { running = work().catch(() => null); } catch { return Promise.resolve(null); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<null>((r) => { timer = setTimeout(() => r(null), WRITE_TIMEOUT_MS); });
  return Promise.race([running, cap]).finally(() => clearTimeout(timer));
}

function authorized(path: string, req: unknown): boolean {
  if (path.startsWith("/api/cron/")) return true;
  const secret = process.env.CRON_SECRET;
  if (!secret || !(req instanceof Request)) return false;
  return cronBearerMatches(req.headers.get("authorization") ?? "", secret);
}

/** Reads the job's own verdict from its JSON answer: `ok: false` or an error is a failure. */
export async function outcomeOf(res: Response): Promise<{ outcome: "ok" | "failed"; note: string | null }> {
  if (res.status >= 500) return { outcome: "failed", note: `HTTP ${res.status}` };
  if (res.status >= 400) return { outcome: "failed", note: `HTTP ${res.status}` };
  if (!(res.headers.get("content-type") ?? "").includes("json")) return { outcome: "ok", note: null };
  try {
    const text = await res.clone().text();
    if (text.length > BODY_MAX) return { outcome: "ok", note: null };
    const body = JSON.parse(text) as Record<string, unknown>;
    const err = body.error as unknown;
    const reason = typeof err === "string" ? err : err && typeof err === "object" ? String((err as Record<string, unknown>).code ?? (err as Record<string, unknown>).userMessage ?? "error") : typeof body.reason === "string" ? body.reason : null;
    if (body.ok === false) return { outcome: "failed", note: reason ?? "the job reported ok: false" };
    const data = (body.data && typeof body.data === "object" ? body.data : body) as Record<string, unknown>;
    const summary = typeof data.summary === "string" ? data.summary : null;
    // A job that ran but did nothing says so: `ran: false` (with its summary) or `skipped: "<why>"`.
    const skipped = typeof body.skipped === "string" ? body.skipped : typeof data.skipped === "string" ? data.skipped : null;
    if (data.ran === false || skipped) return { outcome: "ok", note: `${IDLE_NOTE_PREFIX}${summary ?? skipped ?? "the job reported it did nothing"}` };
    return { outcome: "ok", note: summary };
  } catch {
    return { outcome: "ok", note: null };
  }
}

export function withEngineRun<A extends unknown[], R extends Response>(
  path: string,
  handler: (...args: A) => R | Promise<R>,
  deps: { clock?: () => number; random?: () => number } = {},
): (...args: A) => Promise<R> {
  const clock = deps.clock ?? Date.now;
  const random = deps.random ?? Math.random;
  return async (...args: A): Promise<R> => {
    if (!authorized(path, args[0])) return handler(...args);
    const started = clock();
    const row = await capped(() => prisma.engineJobRun.create({ data: { job: path, startedAt: new Date(started) }, select: { id: true } }));
    const finish = async (data: { outcome: "ok" | "failed"; httpStatus: number | null; note: string | null }) => {
      if (!row) return;
      const finishedAt = clock();
      await capped(() => prisma.engineJobRun.update({
        where: { id: row.id },
        data: { ...data, note: data.note ? data.note.slice(0, NOTE_MAX) : null, finishedAt: new Date(finishedAt), durationMs: Math.max(0, finishedAt - started) },
      }));
      // Keep the table small without a separate job: about one finish in fifty clears old rows.
      if (random() < 0.02) await capped(() => prisma.engineJobRun.deleteMany({ where: { startedAt: { lt: new Date(finishedAt - ENGINE_RUN_RETENTION_MS) } } }));
    };
    let res: R;
    try {
      res = await handler(...args);
    } catch (err) {
      await finish({ outcome: "failed", httpStatus: null, note: err instanceof Error ? err.message : String(err) });
      throw err;
    }
    const verdict = await outcomeOf(res);
    await finish({ ...verdict, httpStatus: res.status });
    return res;
  };
}

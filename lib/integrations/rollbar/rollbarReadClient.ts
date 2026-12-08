import "server-only";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Rollbar read-only client: active error items in one environment, shown as a release signal.
 * GET https://api.rollbar.com/api/1/items/ with a project "read" access token (never a write token).
 * Only the first page (about 100 items) is read. Critical and error items count as alerting, warnings as
 * warning. This is "open errors now", not "new in this release". Never resolves, mutes or assigns items.
 * Built to Rollbar's published API; live acceptance pending.
 */
export interface RollbarItem { id: string; title: string; level: "critical" | "error" | "warning" | "other"; occurrences: number | null }
const ENV = /^[A-Za-z0-9_.-]{1,64}$/;
const LEVELS: Record<string, RollbarItem["level"]> = { "50": "critical", critical: "critical", "40": "error", error: "error", "30": "warning", warning: "warning" };

export function parseRollbar(body: unknown): RollbarItem[] {
  const items = isRecord(body) && isRecord(body.result) && Array.isArray(body.result.items) ? body.result.items : null;
  if (!items || items.length > 200 || (isRecord(body) && body.err !== undefined && body.err !== 0)) throw new Error("rollbar_response_invalid");
  return items.filter(isRecord).flatMap((i) => {
    const id = typeof i.id === "number" || typeof i.id === "string" ? String(i.id) : null;
    const title = boundedText(i.title, 512);
    if (!id || !/^\d{1,20}$/.test(id) || !title) return [];
    if (typeof i.status === "string" && i.status !== "active") return [];
    const level = LEVELS[String(i.level).toLowerCase()] ?? "other";
    const occ = typeof i.total_occurrences === "number" && Number.isSafeInteger(i.total_occurrences) ? i.total_occurrences : null;
    return [{ id, title, level, occurrences: occ }];
  });
}

export class RollbarReadClient {
  constructor(private readonly token: string, private readonly environment: string) {
    if (!ENV.test(environment)) throw new Error("rollbar_environment_invalid");
    if (!/^[A-Za-z0-9]{20,64}$/.test(token)) throw new Error("rollbar_token_invalid");
  }
  async listActiveItems(): Promise<RollbarItem[]> {
    const q = new URLSearchParams({ status: "active", environment: this.environment });
    return parseRollbar(await getJson(`https://api.rollbar.com/api/1/items/?${q}`, { "x-rollbar-access-token": this.token }, "rollbar"));
  }
}

export function summarizeRollbar(items: RollbarItem[]): { alerting: number; warning: number; ok: number; noData: number } {
  return { alerting: items.filter((i) => i.level === "critical" || i.level === "error").length, warning: items.filter((i) => i.level === "warning").length, ok: 0, noData: 0 };
}

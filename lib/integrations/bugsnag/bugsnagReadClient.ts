import "server-only";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Bugsnag read-only client: open errors in one release stage of one project, shown as a release signal.
 * GET https://api.bugsnag.com/projects/<id>/errors with a personal auth token (Data Access API, X-Version 2).
 * Only the first page (up to 100 errors) is read. Severity "error" counts as alerting, "warning" as warning;
 * "info" is ignored. This is "open errors now", not "new in this release". Never resolves, snoozes or assigns.
 * Built to Bugsnag's published API; live acceptance pending.
 */
export interface BugsnagError { id: string; title: string; severity: "error" | "warning" | "info" }
const PROJECT = /^[a-f0-9]{24}$/;
const STAGE = /^[A-Za-z0-9_.-]{1,64}$/;

export function parseBugsnag(body: unknown): BugsnagError[] {
  if (!Array.isArray(body) || body.length > 200) throw new Error("bugsnag_response_invalid");
  return body.filter(isRecord).flatMap((e) => {
    const id = typeof e.id === "string" && /^[A-Za-z0-9]{1,40}$/.test(e.id) ? e.id : null;
    const title = boundedText(e.error_class, 256);
    if (!id || !title) return [];
    if (typeof e.status === "string" && e.status !== "open") return [];
    const severity = e.severity === "error" || e.severity === "warning" ? e.severity : "info";
    return [{ id, title, severity }];
  });
}

export class BugsnagReadClient {
  constructor(private readonly token: string, private readonly projectId: string, private readonly stage: string) {
    if (!PROJECT.test(projectId)) throw new Error("bugsnag_project_invalid");
    if (!STAGE.test(stage)) throw new Error("bugsnag_stage_invalid");
    if (!/^[A-Za-z0-9-]{20,64}$/.test(token)) throw new Error("bugsnag_token_invalid");
  }
  async listOpenErrors(): Promise<BugsnagError[]> {
    const q = new URLSearchParams([
      ["filters[error.status][][type]", "eq"], ["filters[error.status][][value]", "open"],
      ["filters[app.release_stage][][type]", "eq"], ["filters[app.release_stage][][value]", this.stage],
      ["per_page", "100"],
    ]);
    return parseBugsnag(await getJson(`https://api.bugsnag.com/projects/${this.projectId}/errors?${q}`, { authorization: `token ${this.token}`, "x-version": "2" }, "bugsnag"));
  }
}

export function summarizeBugsnag(errors: BugsnagError[]): { alerting: number; warning: number; ok: number; noData: number } {
  return { alerting: errors.filter((e) => e.severity === "error").length, warning: errors.filter((e) => e.severity === "warning").length, ok: 0, noData: 0 };
}

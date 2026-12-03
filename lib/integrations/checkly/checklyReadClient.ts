import "server-only";

import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Checkly read-only client: the current status of every check (synthetic API and browser monitoring),
 * counted in release verification. GET https://api.checklyhq.com/v1/check-statuses with a user API key and
 * the x-checkly-account header. A failing or erroring check counts as alerting and a degraded one as warning.
 * Never runs, edits or mutes checks. Live acceptance with a real account is pending.
 */
export interface ChecklyStatus { checkId: string; name: string; failing: boolean; degraded: boolean }

export function parseCheckStatuses(body: unknown): ChecklyStatus[] {
  if (!Array.isArray(body) || body.length > 5000) throw new Error("checkly_response_invalid");
  return body.filter(isRecord).flatMap((c) => {
    const checkId = boundedText(c.checkId, 64), name = boundedText(c.name, 256);
    if (!checkId || !/^[A-Za-z0-9-]+$/.test(checkId) || !name) return [];
    return [{ checkId, name, failing: c.hasFailures === true || c.hasErrors === true, degraded: c.isDegraded === true }];
  });
}

export const summarizeCheckStatuses = (checks: readonly ChecklyStatus[]) => {
  const alerting = checks.filter((c) => c.failing).length;
  const warning = checks.filter((c) => !c.failing && c.degraded).length;
  return { alerting, warning, ok: checks.length - alerting - warning, noData: 0 };
};

export class ChecklyReadClient {
  constructor(private readonly apiKey: string, private readonly accountId: string) {
    if (!/^(cu_)?[A-Za-z0-9_]{20,100}$/.test(apiKey)) throw new Error("checkly_api_key_invalid");
    if (!/^[0-9a-f-]{36}$/i.test(accountId)) throw new Error("checkly_account_invalid");
  }
  async listStatuses(): Promise<ChecklyStatus[]> {
    return parseCheckStatuses(await getJson("https://api.checklyhq.com/v1/check-statuses", { authorization: `Bearer ${this.apiKey}`, "x-checkly-account": this.accountId }, "checkly"));
  }
}

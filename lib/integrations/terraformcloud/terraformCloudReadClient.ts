import "server-only";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * HCP Terraform (Terraform Cloud) read-only client: the newest run of one workspace, shown as a release
 * signal. GET https://app.terraform.io/api/v2/workspaces/<id>/runs?page[size]=1 with a read-only team or user
 * token. errored/canceled-by-error/policy_soft_failed-style failures count as alerting, runs waiting for a person
 * (planned, cost_estimated, policy_override, pending approval) as warning, applied or planned_and_finished as ok,
 * anything else as no data. Terraform Enterprise (self-hosted) is not supported. Never plans, applies or
 * discards. Built to the published API; live acceptance pending.
 */
export interface TerraformRun { id: string; status: string; message: string | null }
const WS = /^ws-[A-Za-z0-9]{8,32}$/;
const ALERT = new Set(["errored", "policy_soft_failed", "planned_and_saved_failed"]);
const WAIT = new Set(["planned", "cost_estimated", "policy_checked", "policy_override", "confirmed", "pending", "plan_queued", "planning", "applying", "apply_queued", "post_plan_running", "pre_plan_running"]);
const OK = new Set(["applied", "planned_and_finished", "planned_and_saved"]);

export function parseTerraformRuns(body: unknown): TerraformRun | null {
  if (!isRecord(body) || !Array.isArray(body.data) || body.data.length > 20) throw new Error("terraformcloud_response_invalid");
  const d = body.data.find(isRecord);
  if (!d) return null;
  const id = boundedText(d.id, 64), a = isRecord(d.attributes) ? d.attributes : null;
  const status = a ? boundedText(a.status, 64) : null;
  if (!id || !/^run-[A-Za-z0-9]+$/.test(id) || !status) throw new Error("terraformcloud_response_invalid");
  return { id, status, message: boundedText(a?.message, 256) };
}

export class TerraformCloudReadClient {
  constructor(private readonly workspaceId: string, private readonly token: string) {
    if (!WS.test(workspaceId)) throw new Error("terraformcloud_workspace_invalid");
    if (!/^[A-Za-z0-9._-]{20,200}$/.test(token)) throw new Error("terraformcloud_token_invalid");
  }
  async latestRun(): Promise<TerraformRun | null> {
    return parseTerraformRuns(await getJson(`https://app.terraform.io/api/v2/workspaces/${this.workspaceId}/runs?page%5Bsize%5D=1`, { authorization: `Bearer ${this.token}`, accept: "application/vnd.api+json" }, "terraformcloud"));
  }
}

export function summarizeTerraformRun(r: TerraformRun | null): { alerting: number; warning: number; ok: number; noData: number } {
  if (!r) return { alerting: 0, warning: 0, ok: 0, noData: 1 };
  return { alerting: ALERT.has(r.status) ? 1 : 0, warning: WAIT.has(r.status) ? 1 : 0, ok: OK.has(r.status) ? 1 : 0, noData: ALERT.has(r.status) || WAIT.has(r.status) || OK.has(r.status) ? 0 : 1 };
}

import "server-only";
import { getJson, isRecord } from "../readOnlyHttp";

/**
 * SonarCloud read-only client: the quality gate result of one project (optionally one branch), shown as a
 * release signal. GET https://sonarcloud.io/api/qualitygates/project_status with a read-only token.
 * Gate ERROR counts as alerting, WARN as warning, OK as ok and NONE (never analysed) as no data.
 * Never changes gates, issues or projects. Built to SonarCloud's published API; live acceptance pending.
 * Self-hosted SonarQube is not supported yet.
 */
export type SonarGateStatus = "OK" | "WARN" | "ERROR" | "NONE";
export interface SonarGate { status: SonarGateStatus; failedConditions: string[] }
const KEY = /^[A-Za-z0-9_.:-]{1,400}$/;
const BRANCH = /^[A-Za-z0-9_./@-]{1,255}$/;

export function parseSonarGate(body: unknown): SonarGate {
  const ps = isRecord(body) && isRecord(body.projectStatus) ? body.projectStatus : null;
  const status = ps?.status;
  if (!ps || (status !== "OK" && status !== "WARN" && status !== "ERROR" && status !== "NONE")) throw new Error("sonarcloud_response_invalid");
  const conditions = Array.isArray(ps.conditions) ? ps.conditions.slice(0, 50) : [];
  const failedConditions = conditions.filter(isRecord).filter((c) => c.status === "ERROR" || c.status === "WARN")
    .flatMap((c) => (typeof c.metricKey === "string" && /^[a-z_]{1,64}$/.test(c.metricKey) ? [c.metricKey] : []));
  return { status, failedConditions };
}

export class SonarCloudReadClient {
  constructor(private readonly projectKey: string, private readonly token: string | null, private readonly branch: string | null = null) {
    if (!KEY.test(projectKey)) throw new Error("sonarcloud_project_invalid");
    if (branch !== null && !BRANCH.test(branch)) throw new Error("sonarcloud_branch_invalid");
    if (token !== null && !/^[A-Za-z0-9_.-]{20,100}$/.test(token)) throw new Error("sonarcloud_token_invalid");
  }
  async qualityGate(): Promise<SonarGate> {
    const q = new URLSearchParams({ projectKey: this.projectKey, ...(this.branch ? { branch: this.branch } : {}) });
    return parseSonarGate(await getJson(`https://sonarcloud.io/api/qualitygates/project_status?${q}`, this.token === null ? {} : { authorization: `Bearer ${this.token}` }, "sonarcloud"));
  }
}

export function summarizeSonarGate(g: SonarGate): { alerting: number; warning: number; ok: number; noData: number } {
  return { alerting: g.status === "ERROR" ? 1 : 0, warning: g.status === "WARN" ? 1 : 0, ok: g.status === "OK" ? 1 : 0, noData: g.status === "NONE" ? 1 : 0 };
}

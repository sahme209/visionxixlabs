import "server-only";

import { boundedText, getJson, isoTime, isRecord, providerLink } from "../readOnlyHttp";
import type { JenkinsJob, JenkinsResult } from "../jenkins/jenkinsReadClient";

/**
 * Buildkite read-only client: the newest build of each pipeline in one organization, optionally on one
 * branch. GET https://api.buildkite.com/v2/organizations/{org}/builds?per_page=100 with an API access token
 * that has read_builds. Only the newest 100 builds are read, so a pipeline with no build among them is not
 * listed. GET only: never creates, rebuilds or cancels builds. Tokens may be the older plain form or the
 * current dotted bkua_<id>.<secret> form (seen on a real account on 2026-12-03). Live read passed on a real organization (2026-12-03).
 */
const STATE: Record<string, JenkinsResult> = { passed: "SUCCESS", failed: "FAILURE", failing: "FAILURE", running: "IN_PROGRESS", scheduled: "IN_PROGRESS", creating: "IN_PROGRESS", blocked: "IN_PROGRESS", canceled: "ABORTED", canceling: "ABORTED", skipped: "NOT_BUILT", not_run: "NOT_BUILT" };
export const validBuildkiteOrg = (v: string) => /^[a-z0-9][a-z0-9-]{0,99}$/.test(v);

export function parseBuildkiteBuilds(body: unknown): JenkinsJob[] {
  if (!Array.isArray(body) || body.length > 100) throw new Error("buildkite_response_invalid");
  const seen = new Map<string, JenkinsJob>();
  for (const b of body.filter(isRecord)) {
    const p = isRecord(b.pipeline) ? b.pipeline : null;
    const name = p ? boundedText(p.name, 200) : null;
    if (!p || !name || seen.has(name) || !Number.isSafeInteger(b.number)) continue;
    seen.set(name, { name, url: providerLink(b.web_url, "buildkite.com"), lastBuild: { number: b.number as number, result: STATE[String(b.state)] ?? "UNKNOWN", at: isoTime(b.finished_at) ?? isoTime(b.created_at) } });
  }
  return [...seen.values()];
}

export class BuildkiteReadClient {
  constructor(private readonly token: string, private readonly org: string, private readonly branch: string | null) {
    if (token.length < 20 || token.length > 100 || !/^(bkua_)?[A-Za-z0-9]+(\.[A-Za-z0-9]+)?$/.test(token)) throw new Error("buildkite_token_invalid");
    if (!validBuildkiteOrg(org)) throw new Error("buildkite_org_invalid");
    if (branch !== null && !/^[A-Za-z0-9._/-]{1,200}$/.test(branch)) throw new Error("buildkite_branch_invalid");
  }
  async listJobs(): Promise<JenkinsJob[]> {
    const q = new URLSearchParams({ per_page: "100", ...(this.branch ? { branch: this.branch } : {}) });
    return parseBuildkiteBuilds(await getJson(`https://api.buildkite.com/v2/organizations/${this.org}/builds?${q}`, { authorization: `Bearer ${this.token}` }, "buildkite"));
  }
}

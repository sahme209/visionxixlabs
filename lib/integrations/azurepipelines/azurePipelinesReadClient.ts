import "server-only";

import { boundedText, getJson, isoTime, isRecord, providerLink } from "../readOnlyHttp";
import type { JenkinsJob, JenkinsResult } from "../jenkins/jenkinsReadClient";

/**
 * Azure Pipelines read-only client: the newest build of each pipeline definition in one Azure DevOps
 * project. GET https://dev.azure.com/{org}/{project}/_apis/build/builds?api-version=7.1&$top=100 with a
 * personal access token that has Build (Read) only. Only the newest 100 builds are read. GET only: never
 * queues, retries or cancels a run. Azure DevOps Server (on-premises) is not supported. Live read passed 2026-12-03 against a real
 * organization (one succeeded and one failed pipeline).
 */
const RESULT: Record<string, JenkinsResult> = { succeeded: "SUCCESS", partiallySucceeded: "UNSTABLE", failed: "FAILURE", canceled: "ABORTED" };
export const validAzureDevOpsOrg = (v: string) => /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/.test(v);
export const validAzureDevOpsProject = (v: string) => /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(v) && !v.endsWith(".") && !v.endsWith(" ");

export function parseAzureBuilds(body: unknown): JenkinsJob[] {
  if (!isRecord(body) || !Array.isArray(body.value) || body.value.length > 100) throw new Error("azure_pipelines_response_invalid");
  const seen = new Map<string, JenkinsJob>();
  for (const b of body.value.filter(isRecord)) {
    const d = isRecord(b.definition) ? b.definition : null;
    const name = d ? boundedText(d.name, 200) : null;
    if (!name || seen.has(name) || !Number.isSafeInteger(b.id)) continue;
    const status = String(b.status);
    const result: JenkinsResult = status === "inProgress" || status === "notStarted" || status === "postponed" ? "IN_PROGRESS" : status === "cancelling" ? "ABORTED" : RESULT[String(b.result)] ?? "UNKNOWN";
    const links = isRecord(b._links) && isRecord(b._links.web) ? b._links.web.href : null;
    seen.set(name, { name, url: providerLink(links, "dev.azure.com") ?? providerLink(links, "visualstudio.com"), lastBuild: { number: b.id as number, result, at: isoTime(b.finishTime) ?? isoTime(b.queueTime) } });
  }
  return [...seen.values()];
}

export class AzurePipelinesReadClient {
  constructor(private readonly org: string, private readonly project: string, private readonly pat: string) {
    if (!validAzureDevOpsOrg(org)) throw new Error("azure_pipelines_org_invalid");
    if (!validAzureDevOpsProject(project)) throw new Error("azure_pipelines_project_invalid");
    if (!/^[A-Za-z0-9]{20,100}$/.test(pat)) throw new Error("azure_pipelines_token_invalid");
  }
  async listJobs(): Promise<JenkinsJob[]> {
    const url = `https://dev.azure.com/${this.org}/${encodeURIComponent(this.project)}/_apis/build/builds?api-version=7.1&queryOrder=queueTimeDescending&%24top=100`;
    return parseAzureBuilds(await getJson(url, { authorization: `Basic ${Buffer.from(`:${this.pat}`).toString("base64")}` }, "azure_pipelines"));
  }
}

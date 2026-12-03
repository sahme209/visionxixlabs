import "server-only";

import { boundedText, getJson, isoTime, isRecord } from "../readOnlyHttp";
import type { JenkinsJob, JenkinsResult } from "../jenkins/jenkinsReadClient";

/**
 * CircleCI read-only client: the workflows of the newest pipeline on one branch of one project, shown as
 * CI jobs with their result. GET https://circleci.com/api/v2/project/{slug}/pipeline?branch=… then
 * GET /api/v2/pipeline/{id}/workflow, with a personal API token in the Circle-Token header. GET only:
 * never triggers, reruns, approves or cancels anything. Both responses were checked on a real account on
 * 2026-12-03 (passing and failing workflows); a live read with a personal API token passed the same day.
 */
const HOST = "https://circleci.com/api/v2";
export const validCircleCiProjectSlug = (v: string) => /^(gh|github|bb|bitbucket|circleci)\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(v) && !v.includes("..");
export const validBranch = (v: string) => /^[A-Za-z0-9._/-]{1,200}$/.test(v) && !v.includes("..") && !v.startsWith("/");

const STATUS: Record<string, JenkinsResult> = { success: "SUCCESS", failed: "FAILURE", error: "FAILURE", failing: "FAILURE", unauthorized: "FAILURE", running: "IN_PROGRESS", on_hold: "IN_PROGRESS", canceled: "ABORTED", not_run: "NOT_BUILT" };

export function parseCircleWorkflows(body: unknown, pipelineNumber: number | null): JenkinsJob[] {
  if (!isRecord(body) || !Array.isArray(body.items) || body.items.length > 200) throw new Error("circleci_response_invalid");
  return body.items.filter(isRecord).flatMap((w) => {
    const name = boundedText(w.name, 200), id = boundedText(w.id, 64), slug = boundedText(w.project_slug, 220);
    if (!name || !id || !/^[0-9a-f-]{36}$/.test(id)) return [];
    const url = slug && pipelineNumber !== null && validCircleCiProjectSlug(slug) ? `https://app.circleci.com/pipelines/${slug}/${pipelineNumber}/workflows/${id}` : null;
    return [{ name, url, lastBuild: { number: pipelineNumber ?? 0, result: STATUS[String(w.status)] ?? "UNKNOWN", at: isoTime(w.stopped_at) ?? isoTime(w.created_at) } }];
  });
}

export class CircleCiReadClient {
  constructor(private readonly token: string, private readonly projectSlug: string, private readonly branch: string) {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new Error("circleci_token_invalid");
    if (!validCircleCiProjectSlug(projectSlug)) throw new Error("circleci_project_invalid");
    if (!validBranch(branch)) throw new Error("circleci_branch_invalid");
  }
  async listJobs(): Promise<JenkinsJob[]> {
    const headers = { "circle-token": this.token };
    const slug = this.projectSlug.split("/").map(encodeURIComponent).join("/");
    const pipelines = await getJson(`${HOST}/project/${slug}/pipeline?branch=${encodeURIComponent(this.branch)}`, headers, "circleci");
    if (!isRecord(pipelines) || !Array.isArray(pipelines.items)) throw new Error("circleci_response_invalid");
    const newest = pipelines.items.find(isRecord);
    if (!newest) return [];
    const id = boundedText(newest.id, 64);
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new Error("circleci_response_invalid");
    const number = Number.isSafeInteger(newest.number) ? (newest.number as number) : null;
    return parseCircleWorkflows(await getJson(`${HOST}/pipeline/${id}/workflow`, headers, "circleci"), number);
  }
}

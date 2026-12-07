import { MERGE_CHECK_CONTEXT } from "@/lib/integrations/forgejo/mergeCheck";

/**
 * Which pull requests a GitHub webhook delivery changes the V19 merge check for. Pure.
 * A pull request opened, pushed to, edited or relabelled; a review submitted or dismissed;
 * a check suite or commit status finishing. V19's own `v19/merge-check` status is ignored,
 * so posting it never triggers another check.
 */
export interface MergeCheckTarget { owner: string; name: string; numbers: number[]; commitSha: string | null }

const PULL_ACTIONS = new Set(["opened", "reopened", "synchronize", "edited", "labeled", "unlabeled", "ready_for_review"]);
const segment = /^[A-Za-z0-9_.-]{1,100}$/;
const sha = /^[a-f0-9]{40}$/;

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : null;
const num = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;

export function mergeCheckTarget(eventKind: string, payload: unknown): MergeCheckTarget | null {
  const p = obj(payload);
  const repo = obj(p?.repository);
  const owner = obj(repo?.owner)?.login;
  const name = repo?.name;
  if (typeof owner !== "string" || typeof name !== "string" || !segment.test(owner) || !segment.test(name)) return null;
  const action = typeof p?.action === "string" ? p.action : "";
  if (eventKind === "pull_request") {
    const number = num(obj(p?.pull_request)?.number);
    return number && PULL_ACTIONS.has(action) ? { owner, name, numbers: [number], commitSha: null } : null;
  }
  if (eventKind === "pull_request_review") {
    const number = num(obj(p?.pull_request)?.number);
    return number && (action === "submitted" || action === "dismissed" || action === "edited") ? { owner, name, numbers: [number], commitSha: null } : null;
  }
  if (eventKind === "check_suite") {
    if (action !== "completed") return null;
    const suite = obj(p?.check_suite);
    const numbers = (Array.isArray(suite?.pull_requests) ? suite.pull_requests : []).map((pr) => num(obj(pr)?.number)).filter((n): n is number => n !== null).slice(0, 10);
    const head = suite?.head_sha;
    if (numbers.length) return { owner, name, numbers, commitSha: null };
    return typeof head === "string" && sha.test(head) ? { owner, name, numbers: [], commitSha: head } : null;
  }
  if (eventKind === "status") {
    if (p?.context === MERGE_CHECK_CONTEXT) return null;
    if (p?.state === "pending") return null;
    const commit = p?.sha;
    return typeof commit === "string" && sha.test(commit) ? { owner, name, numbers: [], commitSha: commit } : null;
  }
  return null;
}

/**
 * Records which configuration an environment resolved to when a deployment
 * was dispatched. Best-effort evidence: a failure leaves the fields null
 * ("not recorded") and never blocks or changes the deployment.
 */
import { MAX_VARIABLES_PER_WORKSPACE, resolvedDigest, type ResolvedVariable, type StoredVariable } from "./scopedVariables";
import { MAX_VARIABLE_SETS, resolveWithSets, type VariableSetDef } from "./variableSets";

export interface ConfigSnapshotRepo {
  configVariable: { findMany(args: { where: { organizationId: string }; take: number; select: { key: true; value: true; scopeKey: true } }): Promise<StoredVariable[]> };
  environment: { findFirst(args: { where: { id: string; organizationId: string }; select: { tags: true } }): Promise<{ tags: string[] } | null> };
  variableSet: { findMany(args: { where: { organizationId: string }; take: number; select: { slug: true; name: true; selector: true } }): Promise<VariableSetDef[]> };
  deploymentExecution: { updateMany(args: { where: { id: string; organizationId: string; configDigest: null }; data: { configDigest: string; configSnapshot: Array<[string, string]> } }): Promise<{ count: number }> };
}

export type ConfigSnapshotOutcome = { recorded: true; digest: string; count: number } | { recorded: false; reason: "already_recorded" | "unavailable" };

export const WORKFLOW_VARIABLES_TAG = "workflow-variables:on";
/** Inputs to workflow_dispatch are capped at 65,535 characters in total; leave room for the others. */
export const MAX_WORKFLOW_VARIABLES_CHARS = 60_000;

/** Whether this environment passes its resolved variables to the deploy workflow (v19_variables input). */
export function workflowVariablesEnabled(tags: readonly string[] | null | undefined): boolean {
  return (tags ?? []).includes(WORKFLOW_VARIABLES_TAG);
}

/**
 * The v19_variables workflow input: one JSON object of key to value, keys in resolved order. Secret
 * references (secret://...) pass through unresolved; plain variables can't hold secrets. Null when the
 * result would be too large for GitHub to accept.
 */
export function encodeWorkflowVariables(resolved: readonly ResolvedVariable[]): string | null {
  const json = JSON.stringify(Object.fromEntries(resolved.map((v) => [v.key, v.value])));
  return json.length <= MAX_WORKFLOW_VARIABLES_CHARS ? json : null;
}

/** A recorded snapshot ([key, value] pairs) read back as variables; null when none was recorded or it is malformed. */
export function snapshotVariables(snapshot: unknown): ResolvedVariable[] | null {
  if (!Array.isArray(snapshot)) return null;
  const out: ResolvedVariable[] = [];
  for (const pair of snapshot) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || typeof pair[1] !== "string") return null;
    out.push({ key: pair[0], value: pair[1], source: "environment" });
  }
  return out;
}

/** The variables an environment resolves to right now (workspace, matching sets, environment overrides). Throws when they can't be read. */
export async function resolveDeploymentVariables(repo: ConfigSnapshotRepo, input: { organizationId: string; environmentId: string }): Promise<ResolvedVariable[]> {
  const [variables, environment, sets] = await Promise.all([
    repo.configVariable.findMany({ where: { organizationId: input.organizationId }, take: MAX_VARIABLES_PER_WORKSPACE, select: { key: true, value: true, scopeKey: true } }),
    repo.environment.findFirst({ where: { id: input.environmentId, organizationId: input.organizationId }, select: { tags: true } }),
    repo.variableSet.findMany({ where: { organizationId: input.organizationId }, take: MAX_VARIABLE_SETS, select: { slug: true, name: true, selector: true } }),
  ]);
  return resolveWithSets(variables, { id: input.environmentId, tags: environment?.tags ?? [] }, sets).resolved;
}

/**
 * Record the configuration a deployment ran with. Pass `resolved` when the same variables were handed to
 * the workflow, so the recorded snapshot is exactly what it received.
 */
export async function recordDeploymentConfigSnapshot(repo: ConfigSnapshotRepo, input: { organizationId: string; environmentId: string; executionId: string; resolved?: readonly ResolvedVariable[] }): Promise<ConfigSnapshotOutcome> {
  try {
    const resolved = input.resolved ?? await resolveDeploymentVariables(repo, input);
    const digest = resolvedDigest(resolved);
    const result = await repo.deploymentExecution.updateMany({
      where: { id: input.executionId, organizationId: input.organizationId, configDigest: null },
      data: { configDigest: digest, configSnapshot: resolved.map((v) => [v.key, v.value]) },
    });
    return result.count === 1 ? { recorded: true, digest, count: resolved.length } : { recorded: false, reason: "already_recorded" };
  } catch {
    return { recorded: false, reason: "unavailable" };
  }
}

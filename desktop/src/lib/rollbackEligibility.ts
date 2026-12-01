import type { DeploymentExecution } from "./desktopClient";
/**
 * An earlier success of the same repository in the same environment, while a newer success exists; or
 * the last success itself when a later deployment failed (redeploying the last good release recovers).
 */
export function canRollBackTo(execution: DeploymentExecution, all: DeploymentExecution[]): boolean {
  if (execution.status !== "completed" || execution.conclusion !== "success" || !execution.sourceCommitSha) return false;
  const same = all.filter((other) => other.environmentId === execution.environmentId && other.repositoryFullName === execution.repositoryFullName && other.status === "completed")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const newest = same.find((other) => other.conclusion === "success");
  const newestAttempt = same[0];
  if (newestAttempt && newestAttempt.conclusion !== "success" && newest && newestAttempt.id !== newest.id) return true;
  return Boolean(newest && newest.id !== execution.id && newest.sourceCommitSha !== execution.sourceCommitSha);
}


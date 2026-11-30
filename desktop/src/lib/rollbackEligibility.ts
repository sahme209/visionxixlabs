import type { DeploymentExecution } from "./desktopClient";
/** An earlier success of the same repository in the same environment, while a newer success exists. */
export function canRollBackTo(execution: DeploymentExecution, all: DeploymentExecution[]): boolean {
  if (execution.status !== "completed" || execution.conclusion !== "success" || !execution.sourceCommitSha) return false;
  const newest = all
    .filter((other) => other.environmentId === execution.environmentId && other.repositoryFullName === execution.repositoryFullName && other.status === "completed" && other.conclusion === "success")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return Boolean(newest && newest.id !== execution.id && newest.sourceCommitSha !== execution.sourceCommitSha);
}


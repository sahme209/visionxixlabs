-- Rollback to an earlier successful deployment: which execution it restores, and the branch-head
-- commit whose verified workflow runs it. Additive, nullable; existing rows are unchanged.
ALTER TABLE "DeploymentExecution" ADD COLUMN "rollbackOfExecutionId" TEXT;
ALTER TABLE "DeploymentExecution" ADD COLUMN "dispatchCommitSha" TEXT;

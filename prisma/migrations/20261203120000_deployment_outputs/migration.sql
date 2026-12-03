-- Deployment outputs reported by the deploy workflow, read by the next stage.
ALTER TABLE "DeploymentExecution" ADD COLUMN "outputs" JSONB;

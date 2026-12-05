-- Build mode: lets the workspace Agent create, commit to and open pull requests
-- from its own v19/* working branches without a per-action approval. Admins can
-- turn it off. Deployments, environments and production stay approval-gated.
ALTER TABLE "WorkspaceAgentIdentity" ADD COLUMN IF NOT EXISTS "devBranchWrites" BOOLEAN NOT NULL DEFAULT true;

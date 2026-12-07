-- Agent goals: the model background goal steps run on (null = the same model as the Agent). Additive only.
ALTER TABLE "WorkspaceAgentIdentity" ADD COLUMN IF NOT EXISTS "backgroundModel" TEXT;

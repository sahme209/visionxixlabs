-- Agent goals: running usage (model calls and provider-reported tokens) and the background model last used.
ALTER TABLE "AgentGoal" ADD COLUMN IF NOT EXISTS "modelCalls" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentGoal" ADD COLUMN IF NOT EXISTS "inputTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentGoal" ADD COLUMN IF NOT EXISTS "outputTokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentGoal" ADD COLUMN IF NOT EXISTS "lastModel" TEXT;

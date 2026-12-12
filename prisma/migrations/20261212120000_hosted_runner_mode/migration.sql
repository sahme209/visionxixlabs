-- A person starts each waiting run on V19's machine ("ask", the default) or every waiting run starts ("auto").
ALTER TABLE "HostedRunnerSetting" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'ask';

-- Per-tool "Ask" rule on agent connectors (Apps & Skills → Connectors).
ALTER TABLE "WorkspaceMcpServer" ADD COLUMN IF NOT EXISTS "askTools" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

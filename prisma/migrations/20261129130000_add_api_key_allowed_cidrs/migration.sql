-- API key IP allowlist (additive; existing keys keep working from any address).
ALTER TABLE "ApiKey" ADD COLUMN "allowedCidrs" TEXT[] DEFAULT ARRAY[]::TEXT[];

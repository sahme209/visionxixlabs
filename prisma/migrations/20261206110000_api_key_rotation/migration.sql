-- API key rotation and expiry notices.
ALTER TABLE "ApiKey" ADD COLUMN "rotatedAt" TIMESTAMP(3);
ALTER TABLE "ApiKey" ADD COLUMN "replacedById" TEXT;
ALTER TABLE "ApiKey" ADD COLUMN "expiryNoticeAt" TIMESTAMP(3);
CREATE INDEX "ApiKey_expiresAt_idx" ON "ApiKey"("expiresAt");

-- CreateIndex
CREATE INDEX "SecretVersion_retired_idx" ON "SecretVersion"("retiredAt");

-- CreateIndex
CREATE INDEX "SecretChangeRequest_status_updated_idx" ON "SecretChangeRequest"("status", "updatedAt");


-- Preview window round 3: a look can be made for a pull request or an Agent gateway request,
-- not only for a deploy approval. Additive; existing rows keep both columns empty.
ALTER TABLE "PreviewVisit" ADD COLUMN "pullRequestNumber" INTEGER;
ALTER TABLE "PreviewVisit" ADD COLUMN "gatewayRequestId" TEXT;
CREATE INDEX "PreviewVisit_gateway_idx" ON "PreviewVisit"("organizationId", "gatewayRequestId");

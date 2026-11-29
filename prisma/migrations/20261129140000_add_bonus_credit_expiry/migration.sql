-- Bonus AI credits (additive): expiry and the paid pack that granted them. Existing rows stay NULL (no expiry).
ALTER TABLE "AddOnPurchase" ADD COLUMN "expiresAt" TIMESTAMP(3);
ALTER TABLE "AddOnPurchase" ADD COLUMN "parentPurchaseId" TEXT;
CREATE UNIQUE INDEX "AddOnPurchase_parentPurchaseId_key" ON "AddOnPurchase"("parentPurchaseId");

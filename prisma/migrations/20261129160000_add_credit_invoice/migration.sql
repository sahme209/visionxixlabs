-- Pay by invoice: net-30 Stripe invoices for AI credit. Additive.
CREATE TABLE "CreditInvoice" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "stripeInvoiceId" TEXT NOT NULL,
    "stripeCustomerId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "livemode" BOOLEAN NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreditInvoice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CreditInvoice_purchaseId_key" ON "CreditInvoice"("purchaseId");
CREATE UNIQUE INDEX "CreditInvoice_stripeInvoiceId_key" ON "CreditInvoice"("stripeInvoiceId");
CREATE INDEX "CreditInvoice_organizationId_status_dueAt_idx" ON "CreditInvoice"("organizationId", "status", "dueAt");

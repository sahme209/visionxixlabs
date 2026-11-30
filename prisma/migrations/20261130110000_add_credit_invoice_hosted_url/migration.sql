-- Link to the Stripe-hosted page where a credit invoice is paid.
ALTER TABLE "CreditInvoice" ADD COLUMN "hostedInvoiceUrl" TEXT;

-- Audit streams to S3, Azure Blob Storage and Google Cloud Storage keep their (non-secret) storage settings here.
ALTER TABLE "AuditStream" ADD COLUMN "config" JSONB;

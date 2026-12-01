-- Customer round 18: the workforce audit records and change-ticket evidence are append-only too, and
-- TRUNCATE is refused on every audit table (row triggers don't fire on TRUNCATE).
-- Seals gain a version 2 that also covers SecureAuditRecord.
ALTER TABLE "AuditSeal" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "recordCount" INTEGER, ADD COLUMN "recordsRoot" TEXT;

CREATE TRIGGER "SecureAuditRecord_append_only" BEFORE UPDATE OR DELETE ON "SecureAuditRecord" FOR EACH ROW EXECUTE FUNCTION "v19_audit_append_only"();
CREATE TRIGGER "ChangeTicketRecord_append_only" BEFORE UPDATE OR DELETE ON "ChangeTicketRecord" FOR EACH ROW EXECUTE FUNCTION "v19_audit_append_only"();

CREATE TRIGGER "AuditEvent_no_truncate" BEFORE TRUNCATE ON "AuditEvent" FOR EACH STATEMENT EXECUTE FUNCTION "v19_audit_append_only"();
CREATE TRIGGER "AuditSeal_no_truncate" BEFORE TRUNCATE ON "AuditSeal" FOR EACH STATEMENT EXECUTE FUNCTION "v19_audit_append_only"();
CREATE TRIGGER "SecureAuditRecord_no_truncate" BEFORE TRUNCATE ON "SecureAuditRecord" FOR EACH STATEMENT EXECUTE FUNCTION "v19_audit_append_only"();
CREATE TRIGGER "ChangeTicketRecord_no_truncate" BEFORE TRUNCATE ON "ChangeTicketRecord" FOR EACH STATEMENT EXECUTE FUNCTION "v19_audit_append_only"();

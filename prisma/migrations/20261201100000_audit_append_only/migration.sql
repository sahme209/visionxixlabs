-- Audit events and their seals are append-only: the database itself refuses to change or delete them,
-- whatever the application does. (A deliberate retention purge would drop this trigger in a reviewed migration.)
CREATE OR REPLACE FUNCTION "v19_audit_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit records are append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditEvent_append_only" BEFORE UPDATE OR DELETE ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION "v19_audit_append_only"();
CREATE TRIGGER "AuditSeal_append_only" BEFORE UPDATE OR DELETE ON "AuditSeal" FOR EACH ROW EXECUTE FUNCTION "v19_audit_append_only"();

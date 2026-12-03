-- SCIM: keep the name fields identity providers send, and let DELETE hide a user (404) while the row stays for the audit trail.
ALTER TABLE "ScimProvisionedIdentity" ADD COLUMN IF NOT EXISTS "displayName" TEXT;
ALTER TABLE "ScimProvisionedIdentity" ADD COLUMN IF NOT EXISTS "givenName" TEXT;
ALTER TABLE "ScimProvisionedIdentity" ADD COLUMN IF NOT EXISTS "familyName" TEXT;
ALTER TABLE "ScimProvisionedIdentity" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

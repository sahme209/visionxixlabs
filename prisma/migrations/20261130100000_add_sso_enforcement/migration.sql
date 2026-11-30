-- Require company sign-in for verified domains (opt-in per identity provider).
ALTER TABLE "TenantIdentityProvider" ADD COLUMN "enforceSso" BOOLEAN NOT NULL DEFAULT false;

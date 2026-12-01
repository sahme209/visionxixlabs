-- Certificate library: TLS certificates a workspace depends on, with expiry tracking.
CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "host" TEXT,
    "port" INTEGER,
    "environment" TEXT,
    "warnDays" INTEGER NOT NULL DEFAULT 30,
    "subject" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "sans" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "serialNumber" TEXT NOT NULL,
    "fingerprint256" TEXT NOT NULL,
    "notBefore" TIMESTAMP(3) NOT NULL,
    "notAfter" TIMESTAMP(3) NOT NULL,
    "chainLength" INTEGER NOT NULL,
    "chainComplete" BOOLEAN NOT NULL,
    "trusted" BOOLEAN,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "alertLevel" TEXT NOT NULL DEFAULT 'ok',
    "archivedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Certificate_organizationId_name_key" ON "Certificate"("organizationId", "name");
CREATE INDEX "Certificate_organizationId_environment_idx" ON "Certificate"("organizationId", "environment");
CREATE INDEX "Certificate_archivedAt_notAfter_idx" ON "Certificate"("archivedAt", "notAfter");

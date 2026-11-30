-- Shared attempt counters for sign-in, sign-up and verification email limits. Additive.
-- Keys are SHA-256 hashes, so no email address or IP is stored.
CREATE TABLE "AuthRateLimitBucket" (
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "AuthRateLimitBucket_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "AuthRateLimitBucket_windowStart_idx" ON "AuthRateLimitBucket"("windowStart");

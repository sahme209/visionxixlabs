-- Self-hosted Forgejo / Gitea repositories become a first-class git provider,
-- so V19 governance no longer requires GitHub. Additive only: existing rows keep
-- their provider value. ADD VALUE cannot run inside a transaction block on old
-- PostgreSQL; Prisma applies each migration file on its own.
ALTER TYPE "GitProvider" ADD VALUE IF NOT EXISTS 'forgejo';

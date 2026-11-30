-- Branch policies can require GitHub-verified commit signatures.
ALTER TABLE "BranchEnvironmentPolicy" ADD COLUMN "requireSignedCommits" BOOLEAN NOT NULL DEFAULT false;

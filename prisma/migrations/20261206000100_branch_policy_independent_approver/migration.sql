-- Branch policies can require that nobody who wrote or committed the change approves its deploy.
ALTER TABLE "BranchEnvironmentPolicy" ADD COLUMN "requireIndependentApprover" BOOLEAN NOT NULL DEFAULT false;

-- Branch policies can name the checks that count as "tests passing" (additive, default empty = all checks).
ALTER TABLE "BranchEnvironmentPolicy" ADD COLUMN "requiredCheckNames" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- When a member last used the workspace in the browser.
ALTER TABLE "OrgMembership" ADD COLUMN "lastActiveAt" TIMESTAMP(3);

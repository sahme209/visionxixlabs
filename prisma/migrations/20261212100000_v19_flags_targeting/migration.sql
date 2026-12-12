-- V19 Flags: who gets a flag while it is on (always for, never for, attribute rules). Null means everyone.
ALTER TABLE "V19FlagState" ADD COLUMN "targeting" JSONB;
ALTER TABLE "V19FlagFlip" ADD COLUMN "targeting" JSONB;

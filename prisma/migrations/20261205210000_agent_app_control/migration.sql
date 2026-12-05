-- App control: the Agent may operate the V19 desktop app's screens for the person.
-- Additive, defaults to "off"; until this runs the setting reads as off (fails closed).
ALTER TABLE "WorkspaceAgentIdentity" ADD COLUMN IF NOT EXISTS "appControl" TEXT NOT NULL DEFAULT 'off';

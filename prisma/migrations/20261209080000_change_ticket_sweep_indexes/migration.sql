-- Hourly change-ticket sweep and overdue review reminders read across workspaces; these indexes serve them.
-- CreateIndex
CREATE INDEX "V19ChangeTicket_state_windowStart_idx" ON "V19ChangeTicket"("state", "windowStart");

-- CreateIndex
CREATE INDEX "V19ChangeTicket_changeType_windowStart_idx" ON "V19ChangeTicket"("changeType", "windowStart");

-- Round 16 fixes: runbook runs keep their approvers and change ticket; change-ticket records keep the
-- source system's update time for ordering. Additive; existing rows unchanged.
ALTER TABLE "RunbookRun" ADD COLUMN "approverGroupId" TEXT;
ALTER TABLE "RunbookRun" ADD COLUMN "changeTicket" TEXT;
ALTER TABLE "ChangeTicketRecord" ADD COLUMN "sourceUpdatedAt" TIMESTAMP(3);

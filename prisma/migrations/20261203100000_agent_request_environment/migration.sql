-- The workspace environment an agent request named, so its approver group and approval level apply.
ALTER TABLE "AgentGatewayRequest" ADD COLUMN "environmentId" TEXT;

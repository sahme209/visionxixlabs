-- CreateIndex
CREATE INDEX "InboundWebhookDelivery_provider_kind_received_idx" ON "InboundWebhookDelivery"("provider", "eventKind", "receivedAt");


/** Encryption context for an inbound incident webhook's signing secret, bound to the workspace and the endpoint. Kept apart so the customer-key mover can import it without a cycle. */
export const incidentWebhookContext = (organizationId: string, id: string) => `v19.workspace-incident-webhook/v1:${organizationId}:${id}`;

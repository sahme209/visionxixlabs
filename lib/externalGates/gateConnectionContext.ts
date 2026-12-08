/** Vault context binding a deploy-gate connection's token to its workspace, provider and origin. */
export const connectionVaultContext = (organizationId: string, provider: string, baseUrl: string) => `external-gate-connection:${organizationId}:${provider}:${baseUrl}`;

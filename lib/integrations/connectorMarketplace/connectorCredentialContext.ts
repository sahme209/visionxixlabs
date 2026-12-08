/** Encryption context of a workspace connector's stored credential (bound to workspace and connector). */
export const connectorCredentialContext = (organizationId: string, serverId: string) => `connector:${organizationId}:${serverId}`;

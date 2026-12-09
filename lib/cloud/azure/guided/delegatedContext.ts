/** Encryption context of a delegated (guided sign-in) Azure connection's stored credential. Kept apart from the
 * guided service so the customer-key mover can name it without loading that service. */
export const azureDelegatedContext = (org: string, id: string, version: number) => JSON.stringify(["azure-guided-delegated-v1", org, id, version]);

/** Vault context of a connected GCP project's stored tokens, bound to the workspace, the account and its credential version. */
export const gcpAccountContext = (organizationId: string, accountId: string, version: number) =>
  JSON.stringify(["gcp-guided-account-v1", organizationId, accountId, version]);

/**
 * A pairing whose browser approval was refused because the account already has
 * the maximum number of active desktop sessions. It stays approvable: once a
 * session is revoked, approving the same request in the browser completes it.
 */
export const SESSION_CAP_BLOCKED = "blocked_session_cap";

export const SESSION_CAP_NOTICE =
  "This account already has the maximum number of active desktop sessions. Revoke one in the browser under Control → Audit & Security, then select Continue again on the approval page.";

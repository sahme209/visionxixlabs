/** Presentation only: status text never grants connection authority. */
export function isVerifiedIntegrationStatus(status: string): boolean {
  return /^(?:active|connected|connected \(read only\)|verified|validated[ _-]read[ _-]only|[1-9]\d* verified)$/i.test(status.trim());
}

/** One status vocabulary everywhere: Connected, Not connected, Needs attention. Presentation only. */
export function connectionStatusLabel(state: string): string {
  const key = state.trim().toLowerCase();
  if (key === "active" || key === "connected" || key === "verified") return "Connected";
  if (key === "validated_read_only" || key === "read_only_connected") return "Connected (read only)";
  if (key === "unavailable") return "Status unavailable";
  if (key === "checking") return "Checking status";
  if (/^(not_connected|none|disconnected|pending|pending_.*)$/.test(key)) return "Not connected";
  if (/(overdue|error|expired|revoked|failed|needs_|invalid)/.test(key)) return "Needs attention";
  const words = key.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

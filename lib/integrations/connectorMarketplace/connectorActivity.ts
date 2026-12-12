/**
 * What the Agent did through each connector in the last 7 days, read from the audit log's
 * connector.tool_call "result" records (arguments are never stored there, so none are shown).
 * Shared by the cockpit and the desktop app. Pure: no React, server or native imports.
 */

export const ACTIVITY_WINDOW_DAYS = 7;
const RECENT = 8;

export interface ActivityAuditRecord { occurredAt: string; outcome: string; detail?: Record<string, unknown> | null }
export interface ActivityEntry { at: string; tool: string; ok: boolean; approvedByPerson: boolean; reason: string | null }
export interface ConnectorActivity {
  /** Calls in the window, how many failed and how many a person approved first. */
  calls: number; failed: number; approved: number;
  lastAt: string | null;
  /** Newest first, at most 8. */
  recent: ActivityEntry[];
  /** How many of the latest calls in a row failed (0 when the latest one worked). */
  failingStreak: number;
}

const ERROR_WORDS: Record<string, string> = {
  mcp_server_unreachable: "The server didn't answer in time.",
  mcp_server_address_refused: "The server's address isn't public, so V19 refused it.",
  connector_sign_in_expired: "The sign-in expired.",
  mcp_tool_failed: "The tool reported an error.",
};

/** Plain words for a stored error code; codes with an explanation after ":" keep only the code part. */
export function activityReason(error: unknown): string | null {
  if (typeof error !== "string" || !error) return null;
  const code = error.split(":")[0].trim();
  return ERROR_WORDS[code] ?? "The call didn't complete.";
}

/** Per-server activity keyed by the server's registry name, from audit records in any order. */
export function summarizeConnectorActivity(records: readonly ActivityAuditRecord[], now: number = Date.now()): Map<string, ConnectorActivity> {
  const since = now - ACTIVITY_WINDOW_DAYS * 86_400_000;
  const byServer = new Map<string, ActivityEntry[]>();
  for (const r of records) {
    const d = r.detail ?? {};
    if (d.phase !== "result" || typeof d.server !== "string" || typeof d.tool !== "string") continue;
    const t = Date.parse(r.occurredAt);
    if (!Number.isFinite(t) || t < since) continue;
    const ok = r.outcome === "success";
    const entry: ActivityEntry = { at: r.occurredAt, tool: d.tool, ok, approvedByPerson: d.approvedByPerson === true, reason: ok ? null : activityReason(d.error) };
    const list = byServer.get(d.server) ?? [];
    list.push(entry); byServer.set(d.server, list);
  }
  const out = new Map<string, ConnectorActivity>();
  for (const [server, list] of byServer) {
    list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    let failingStreak = 0;
    for (const e of list) { if (e.ok) break; failingStreak++; }
    out.set(server, {
      calls: list.length, failed: list.filter((e) => !e.ok).length, approved: list.filter((e) => e.approvedByPerson).length,
      lastAt: list[0]?.at ?? null, recent: list.slice(0, RECENT), failingStreak,
    });
  }
  return out;
}

/** "14 calls this week · 2 failed", or null when nothing ran. */
export function activityLine(a: ConnectorActivity | null | undefined): string | null {
  if (!a || a.calls === 0) return null;
  return `${a.calls} call${a.calls === 1 ? "" : "s"} this week${a.failed ? ` · ${a.failed} failed` : ""}`;
}

/** "5 min ago" style time for an activity row. */
export function agoShort(at: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor(h / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

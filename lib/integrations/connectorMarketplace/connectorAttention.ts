/**
 * What needs a person's attention on the Connectors page, most urgent first, shared by the cockpit and
 * the desktop app so both put the same next action at the top. Pure: no React, server or native imports.
 *
 * Order: connections the Agent can't use any more (its calls through them fail), then connected ones
 * whose latest calls keep failing, then sign-ins left unfinished, then team requests an admin can
 * answer, then a member's own open request.
 */
import type { ConnectorStateId } from "./connectorLabels";

export interface AttentionCheck { at: string | null; outcome: string | null; detail?: string | null }
export interface AttentionConnector {
  id: string; name: string; state: ConnectorStateId; connection: { kind: string };
  lastCheck?: AttentionCheck | null; request: { at: string; note: string | null; byYou: boolean } | null;
  activity?: { failingStreak: number; recent: ReadonlyArray<{ reason: string | null }> } | null;
  declined?: { at: string; note: string | null; byYou: boolean } | null;
}
export interface AttentionCustom { id: string; title: string; state: ConnectorStateId; lastCheck?: AttentionCheck | null; activity?: AttentionConnector["activity"] }

/** The Agent's latest calls in a row that failed before a connector shows under Needs you. */
export const FAILING_STREAK = 3;

export type AttentionKind = "broken" | "failing" | "sign_in" | "request" | "your_request" | "declined";
export interface AttentionItem {
  key: string; kind: AttentionKind; tone: "urgent" | "waiting" | "info";
  /** Catalog id, or the custom server id when `custom` is true. */
  id: string; custom: boolean; title: string; reason: string;
  /** The one button next to the item; null when the person reading can't act on it. */
  action: { kind: "connect" | "open"; label: string } | null;
  /** A second, quieter choice: an admin can decline a request instead of connecting it. */
  secondary?: { kind: "decline"; label: string };
}

/** How long a member sees that an admin declined their request. */
const DECLINED_SHOWN_MS = 14 * 86_400_000;

const BROKEN_REASON: Record<string, string> = {
  needs_credentials: "Its sign-in expired or the token was revoked.",
  unreachable: "The server stopped answering.",
  refused: "The server refused the connection.",
  invalid_response: "The server answered with something V19 couldn't read.",
};

/** Why a connection stopped working, in plain words, from the last check's outcome code. */
export function brokenReason(check: AttentionCheck | null | undefined): string {
  return (check?.outcome && BROKEN_REASON[check.outcome]) || "The last check failed.";
}

export function connectorAttention(input: { connectors: readonly AttentionConnector[]; custom?: readonly AttentionCustom[]; canManage: boolean; now?: number }): AttentionItem[] {
  const { canManage } = input;
  const items: AttentionItem[] = [];
  const fix = canManage ? "" : " An owner or admin can reconnect it.";
  for (const c of input.connectors) {
    if (c.connection.kind !== "remote") continue;
    if (c.state === "needs_reconnect") items.push({
      key: `broken:${c.id}`, kind: "broken", tone: "urgent", id: c.id, custom: false, title: `${c.name} stopped working`,
      reason: `${brokenReason(c.lastCheck)} The Agent can't use it until it's reconnected.${fix}`,
      action: canManage ? { kind: "connect", label: "Connect again" } : null,
    });
    else if (c.state === "connected" && (c.activity?.failingStreak ?? 0) >= FAILING_STREAK) items.push(failing(c.id, false, c.name, c.activity!, canManage, { kind: "connect", label: "Check again" }));
    else if (c.state === "pending_sign_in") items.push({
      key: `sign_in:${c.id}`, kind: "sign_in", tone: "waiting", id: c.id, custom: false, title: `Sign-in to ${c.name} isn't finished`,
      reason: canManage ? "Someone started connecting it but the browser sign-in didn't complete." : "An admin started connecting it.",
      action: canManage ? { kind: "connect", label: "Finish sign-in" } : null,
    });
    else if (c.request && c.state === "not_connected") {
      const note = c.request.note ? ` “${c.request.note}”` : "";
      if (canManage) items.push({
        key: `request:${c.id}`, kind: "request", tone: "waiting", id: c.id, custom: false,
        title: `${c.request.byYou ? "You" : "A teammate"} asked for ${c.name}`, reason: `Requested ${c.request.at.slice(0, 10)}.${note}`,
        action: { kind: "connect", label: `Connect ${c.name}` }, secondary: { kind: "decline", label: "Decline" },
      });
      else if (c.request.byYou) items.push({
        key: `your_request:${c.id}`, kind: "your_request", tone: "info", id: c.id, custom: false,
        title: `You asked for ${c.name}`, reason: `Waiting for an owner or admin since ${c.request.at.slice(0, 10)}.`, action: null,
      });
    }
    else if (!canManage && c.declined?.byYou && c.state === "not_connected" && (input.now ?? Date.now()) - Date.parse(c.declined.at) < DECLINED_SHOWN_MS) items.push({
      key: `declined:${c.id}`, kind: "declined", tone: "info", id: c.id, custom: false,
      title: `Your request for ${c.name} was declined`, reason: c.declined.note ? `The admin's note: “${c.declined.note}”` : "No note was added. You can ask again with more detail.", action: null,
    });
  }
  for (const s of input.custom ?? []) {
    if (s.state === "needs_reconnect") items.push({
      key: `broken:custom:${s.id}`, kind: "broken", tone: "urgent", id: s.id, custom: true, title: `${s.title} stopped working`,
      reason: `${brokenReason(s.lastCheck)} The Agent can't use it until the server answers again.${canManage ? " Remove it and add it again if its address changed." : fix}`,
      action: canManage ? { kind: "open", label: "Show" } : null,
    });
    else if (s.state === "connected" && (s.activity?.failingStreak ?? 0) >= FAILING_STREAK) items.push(failing(s.id, true, s.title, s.activity!, canManage, { kind: "open", label: "Show" }));
  }
  const rank: Record<AttentionKind, number> = { broken: 0, failing: 1, sign_in: 2, request: 3, your_request: 4, declined: 5 };
  return items.sort((a, b) => rank[a.kind] - rank[b.kind] || a.title.localeCompare(b.title));
}

function failing(id: string, custom: boolean, name: string, activity: NonNullable<AttentionConnector["activity"]>, canManage: boolean, action: AttentionItem["action"]): AttentionItem {
  const last = activity.recent[0]?.reason;
  return {
    key: `failing:${custom ? "custom:" : ""}${id}`, kind: "failing", tone: "urgent", id, custom, title: `The Agent's calls to ${name} keep failing`,
    reason: `The last ${activity.failingStreak} calls failed.${last ? ` ${last}` : ""} The connection itself still checks out.${canManage ? "" : " An owner or admin can look into it."}`,
    action: canManage ? action : null,
  };
}

/** "Checked 5 min ago": when V19 last confirmed the connection, so nothing looks fresher than it is. */
export function checkedAgo(at: string | null | undefined, now: number): string | null {
  if (!at) return null;
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return null;
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  if (mins < 1) return "Checked just now";
  if (mins < 60) return `Checked ${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Checked ${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `Checked ${days} ${days === 1 ? "day" : "days"} ago`;
}

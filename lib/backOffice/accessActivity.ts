/**
 * "Who tried to get in": a pure summary of back office audit rows (`back_office.*`) for the owner.
 * Urgent things first (someone else signed in, failed checks, recovery codes used instead of a
 * passkey), then changes to the lock, then each network that knocked. No I/O; the reader is
 * lib/backOffice/accessActivity.server.ts.
 */

export interface ActivityRow {
  action: string;
  createdAt: Date;
  metadata: unknown;
}

export type ActivityTone = "quiet" | "watch" | "alarm";
export type ActivityKind =
  | "someone_else"
  | "check_failed"
  | "rate_limited"
  | "recovery_used"
  | "recovery_sent"
  | "passkey_added"
  | "passkey_removed"
  | "locked_everywhere"
  | "unlocked"
  | "opened"
  | "locked_prompt";

export interface ActivityEvent {
  kind: ActivityKind;
  at: Date;
  /** One plain sentence. */
  text: string;
  network: string;
  urgent: boolean;
}

export interface NetworkSummary {
  network: string;
  attempts: number;
  refused: number;
  lastAt: Date;
  /** Distinct plain reasons for refusals from this network. */
  reasons: string[];
}

export interface HourBucket {
  /** Start of the hour. */
  at: Date;
  ok: number;
  refused: number;
}

export interface AccessActivity {
  tone: ActivityTone;
  headline: string;
  /** Urgent events, newest first. */
  needsALook: ActivityEvent[];
  /** Passkey and recovery changes, newest first. */
  lockChanges: ActivityEvent[];
  networks: NetworkSummary[];
  /** 24 hourly buckets ending at the current hour. */
  hours: HourBucket[];
  lastUnlock: { at: Date; method: "passkey" | "recovery"; network: string } | null;
  rowsRead: number;
  /** Refusals or lock changes were cut: the picture is missing things that matter. */
  truncated: boolean;
  /** Only the owner's own older visits were cut: counts of allowed visits are a floor. */
  visitsTruncated: boolean;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function meta(row: ActivityRow): Record<string, unknown> {
  return row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {};
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

const CHECK_ERROR: Record<string, string> = {
  code_invalid: "a wrong recovery code",
  authenticator_code: "a wrong authenticator code",
  malformed: "a damaged passkey response",
  wrong_type: "a passkey response of the wrong kind",
  wrong_challenge: "an expired or reused passkey challenge",
  wrong_origin: "a passkey response from another website",
  wrong_rp: "a passkey made for another website",
  user_not_verified: "a passkey used without fingerprint, face or PIN",
  unsupported_algorithm: "a passkey type V19 doesn't accept",
  credential_mismatch: "a passkey this back office doesn't know",
  bad_signature: "a passkey signature that didn't match",
  counter_went_back: "a passkey counter that went backwards (possible copied key)",
};

function checkError(e: unknown): string {
  const key = str(e);
  return (key && CHECK_ERROR[key]) || "a check that failed";
}

/** Classifies one row; null for rows that are not part of the owner's picture. */
export function classifyRow(row: ActivityRow): ActivityEvent | null {
  const m = meta(row);
  const network = str(m.ip) ?? "unknown network";
  const email = str(m.email);
  const outcome = str(m.outcome);
  const at = row.createdAt;
  const base = { at, network };
  switch (row.action) {
    case "back_office.access": {
      if (outcome === "granted") return { ...base, kind: "opened", urgent: false, text: `${email ?? "An owner"} opened the back office.` };
      const reason = str(m.reason);
      if (reason === "hidden" && email) return { ...base, kind: "someone_else", urgent: true, text: `${email} is signed in but isn't an owner, and was shown "not found".` };
      if (reason === "rate_limited") return { ...base, kind: "rate_limited", urgent: true, text: "Too many tries from this network; it was slowed down." };
      if (reason === "step_up") return { ...base, kind: "locked_prompt", urgent: false, text: `${email ?? "An owner"} was asked to unlock.` };
      return null;
    }
    case "back_office.step_up": {
      const method = str(m.method) === "recovery" ? "recovery" : "passkey";
      if (outcome === "ok") {
        if (method === "recovery") {
          const had = m.hadPasskey === true;
          return { ...base, kind: "recovery_used", urgent: had, text: had ? `Unlocked with an emailed code instead of a passkey${email ? ` (${email})` : ""}.` : `First unlock with an emailed code${email ? ` (${email})` : ""}.` };
        }
        return { ...base, kind: "unlocked", urgent: false, text: `Unlocked with passkey${str(m.passkey) ? ` "${str(m.passkey)}"` : ""}.` };
      }
      return { ...base, kind: "check_failed", urgent: true, text: `An unlock failed: ${checkError(m.error)}.` };
    }
    case "back_office.recovery_code":
      if (outcome !== "ok") return null;
      return { ...base, kind: "recovery_sent", urgent: m.hasPasskey === true, text: m.hasPasskey === true ? "A recovery code was emailed even though a passkey exists." : "A first-time unlock code was emailed." };
    case "back_office.passkey_added":
      if (outcome === "ok") return { ...base, kind: "passkey_added", urgent: false, text: `Passkey${str(m.label) ? ` "${str(m.label)}"` : ""} was added.` };
      return { ...base, kind: "check_failed", urgent: true, text: `Adding a passkey failed: ${checkError(m.error)}.` };
    case "back_office.passkey_removed":
      return { ...base, kind: "passkey_removed", urgent: false, text: m.othersLocked === true ? "A passkey was removed and every other browser was locked." : "A passkey was removed." };
    case "back_office.locked_everywhere":
      if (outcome !== "ok") return { ...base, kind: "check_failed", urgent: true, text: "Lock every browser could not be saved; older unlocks may still work until they run out." };
      return { ...base, kind: "locked_everywhere", urgent: false, text: `Every browser was locked${email ? ` by ${email}` : ""}.` };
    default:
      return null;
  }
}

const REFUSAL_KINDS = new Set<ActivityKind>(["someone_else", "check_failed", "rate_limited"]);
const CHANGE_KINDS = new Set<ActivityKind>(["passkey_added", "passkey_removed", "locked_everywhere", "recovery_used", "recovery_sent"]);
const REASON_WORD: Partial<Record<ActivityKind, string>> = {
  someone_else: "someone else signed in",
  check_failed: "failed check",
  rate_limited: "too many tries",
};

export function summarizeAccessActivity(rows: ActivityRow[], nowMs: number, opts: { truncated?: boolean; visitsTruncated?: boolean } = {}): AccessActivity {
  const events = rows
    .map(classifyRow)
    .filter((e): e is ActivityEvent => e !== null)
    .sort((a, b) => b.at.getTime() - a.at.getTime());

  const dayEvents = events.filter((e) => nowMs - e.at.getTime() <= DAY);
  const needsALook = events.filter((e) => e.urgent).slice(0, 12);
  const lockChanges = events.filter((e) => CHANGE_KINDS.has(e.kind)).slice(0, 8);

  const byNetwork = new Map<string, NetworkSummary>();
  for (const e of events) {
    const n = byNetwork.get(e.network) ?? { network: e.network, attempts: 0, refused: 0, lastAt: e.at, reasons: [] };
    n.attempts += 1;
    if (REFUSAL_KINDS.has(e.kind)) {
      n.refused += 1;
      const word = REASON_WORD[e.kind];
      if (word && !n.reasons.includes(word)) n.reasons.push(word);
    }
    if (e.at > n.lastAt) n.lastAt = e.at;
    byNetwork.set(e.network, n);
  }
  const networks = [...byNetwork.values()].sort((a, b) => b.refused - a.refused || b.lastAt.getTime() - a.lastAt.getTime()).slice(0, 8);

  const currentHour = Math.floor(nowMs / HOUR) * HOUR;
  const hours: HourBucket[] = Array.from({ length: 24 }, (_, i) => ({ at: new Date(currentHour - (23 - i) * HOUR), ok: 0, refused: 0 }));
  for (const e of dayEvents) {
    const idx = 23 - Math.floor((currentHour - Math.floor(e.at.getTime() / HOUR) * HOUR) / HOUR);
    if (idx < 0 || idx > 23) continue;
    if (REFUSAL_KINDS.has(e.kind)) hours[idx].refused += 1;
    else hours[idx].ok += 1;
  }

  const unlock = events.find((e) => e.kind === "unlocked" || e.kind === "recovery_used");
  const lastUnlock = unlock ? { at: unlock.at, method: unlock.kind === "unlocked" ? ("passkey" as const) : ("recovery" as const), network: unlock.network } : null;

  const refusedToday = dayEvents.filter((e) => REFUSAL_KINDS.has(e.kind));
  const urgentToday = dayEvents.filter((e) => e.urgent);
  const refusedNetworks = new Set(refusedToday.map((e) => e.network)).size;
  const someoneElse = urgentToday.some((e) => e.kind === "someone_else" || (e.kind === "recovery_used" && e.urgent) || (e.kind === "recovery_sent" && e.urgent));

  let tone: ActivityTone = "quiet";
  let headline = "Quiet. No refused attempts in the last 24 hours.";
  if (urgentToday.length > 0) {
    tone = someoneElse || refusedToday.length >= 3 ? "alarm" : "watch";
    const parts: string[] = [];
    if (refusedToday.length > 0) parts.push(`${refusedToday.length} refused ${refusedToday.length === 1 ? "attempt" : "attempts"} from ${refusedNetworks} ${refusedNetworks === 1 ? "network" : "networks"}`);
    const recovery = urgentToday.filter((e) => e.kind === "recovery_used" || e.kind === "recovery_sent").length;
    if (recovery > 0) parts.push(`${recovery} recovery ${recovery === 1 ? "code" : "codes"} used instead of a passkey`);
    headline = `${parts.join(" and ")} in the last 24 hours.`;
    headline = headline.charAt(0).toUpperCase() + headline.slice(1);
  }

  return { tone, headline, needsALook, lockChanges, networks, hours, lastUnlock, rowsRead: rows.length, truncated: opts.truncated === true, visitsTruncated: opts.visitsTruncated === true };
}

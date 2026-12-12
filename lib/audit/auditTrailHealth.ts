/**
 * Audit trail health (pure): is the workspace's audit history still being sealed, is every audit stream
 * getting it to the customer's own tools, and is retention removing old history as set. Facts are read by
 * auditTrailHealthFacts.ts; drawn by components/cockpit/AuditTrailHealth.tsx at the top of cockpit
 * Audit & security (owners and admins). It also checks scheduled evidence delivery: a pack that failed,
 * one kept in V19 but not written to the chosen bucket, and a schedule whose pack is late.
 * Read-only: it never retries, switches on or removes anything.
 */
import { deliveryErrorText } from "@/lib/compliance/evidenceScheduleShared";

/** Unsealed history older than this means the hourly sealing has stopped for this workspace. */
export const SEAL_STALE_HOURS = 3;
/** A stream whose oldest waiting event is older than this is called behind. */
export const BEHIND_HOURS = 2;
/** Behind, or failing with no delivery, for this long makes a red line. */
export const BAD_HOURS = 24;
/** Waiting events counted at most (the line then says "more than"). */
export const WAITING_CAP = 10_000;
/** A schedule whose pack is this late (the job runs every hour) has stopped running. */
export const EVIDENCE_LATE_HOURS = 3;

export interface AthStream {
  name: string;
  kind: string;
  enabled: boolean;
  consecutiveFailures: number;
  lastError: string | null;
  lastDeliveredAt: Date | null;
  createdAt: Date;
  /** Events newer than the stream's cursor that are ready to send, and the oldest one's time (null when none or unread). */
  waiting: number | null;
  oldestWaitingAt: Date | null;
}
export interface AthEvidenceSchedule {
  name: string;
  enabled: boolean;
  nextRunAt: Date;
  /** delivered | stored | failed, or null before the first pack. */
  lastStatus: string | null;
  lastError: string | null;
  destinationStream: string | null;
}
export interface AthFacts {
  streams: AthStream[];
  /** Retention policy, or null when the workspace keeps everything (no policy row). */
  retention: { retentionDays: number | null; requireStreamed: boolean; lastRunAt: Date | null; lastRunStoppedBy: string | null } | null;
  /** The newest seal's upper bound (null when nothing is sealed yet) and the oldest event after it. */
  sealedThrough: Date | null;
  oldestUnsealedAt: Date | null;
  /** Evidence schedules; null when they couldn't be read (never judged), absent on older callers. */
  evidence?: AthEvidenceSchedule[] | null;
}

export type AthKind = "sealing_stopped" | "window_altered" | "stream_off" | "stream_failing" | "stream_behind" | "retention_waiting" | "retention_key" | "no_outside_copy" | "evidence_failed" | "evidence_late" | "evidence_not_in_bucket";
export interface AthNeed { kind: AthKind; tone: "bad" | "wait"; title: string; detail: string; href: string; action: string }
export interface AuditTrailScene { tone: "ok" | "wait" | "bad"; headline: string; sub: string; needs: AthNeed[] }

export const STREAMS_HREF = "#audit-trail-streams";
export const RETENTION_HREF = "#audit-trail-retention";
export const SEALING_HREF = "/docs/audit-logs#trail-health";
export const EVIDENCE_HREF = "#evidence-schedules-heading";

const HOUR = 3_600_000;
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/** "3 hours" / "2 days" for an age in milliseconds. */
export function ageText(ms: number): string {
  const h = Math.max(1, Math.floor(ms / HOUR));
  return h < 48 ? plural(h, "hour") : plural(Math.floor(h / 24), "day");
}

/** What a stream's last error means, in plain words. */
export function streamErrorWords(code: string | null): string {
  if (!code) return "the destination didn't accept the events";
  if (code.startsWith("token_lost")) return "its token was encrypted with a key that was abandoned";
  if (code === "token_unreadable") return "V19 couldn't open its saved token";
  if (code === "config_invalid") return "its settings are no longer valid";
  if (code.startsWith("destination_refused")) return "its address is private or can't be reached from the internet";
  if (code === "timeout") return "the destination didn't answer within 10 seconds";
  if (code === "network_error") return "the destination couldn't be reached";
  if (code === "redirect_refused") return "the destination answered with a redirect, which V19 never follows";
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return http[1] === "401" || http[1] === "403" ? `the destination refused the token (HTTP ${http[1]})` : `the destination answered HTTP ${http[1]}`;
  return `the destination didn't accept the events (${code.slice(0, 60)})`;
}

const waitingText = (n: number) => (n >= WAITING_CAP ? `more than ${plural(WAITING_CAP, "event")}` : plural(n, "event"));

export function auditTrailHealth(f: AthFacts, now: Date): AuditTrailScene {
  const needs: AthNeed[] = [];
  const t = now.getTime();

  if (f.oldestUnsealedAt && t - f.oldestUnsealedAt.getTime() > SEAL_STALE_HOURS * HOUR) {
    const age = ageText(t - f.oldestUnsealedAt.getTime());
    needs.push({ kind: "sealing_stopped", tone: "bad", title: "New audit history isn't being sealed", detail: `The oldest event without a seal is ${age} old; sealing normally runs every hour. Until it does, changes to that history can't be proven or ruled out. Nothing is lost: the next run that succeeds seals it.`, href: SEALING_HREF, action: "How sealing works" });
  }

  const r = f.retention;
  if (r?.lastRunStoppedBy === "window_altered") {
    needs.push({ kind: "window_altered", tone: "bad", title: "An old audit window no longer matches its seal", detail: "Retention found history that changed after it was sealed, so it kept that window as evidence and sent the integrity alert. Verify the chain and keep the evidence pack.", href: RETENTION_HREF, action: "See retention" });
  }

  for (const s of f.streams) {
    if (!s.enabled) {
      if (s.lastError) needs.push({ kind: "stream_off", tone: "bad", title: `${s.name} was turned off by V19`, detail: `It stopped because ${streamErrorWords(s.lastError)}. Events since then haven't reached it; once it is fixed and on again it resumes from the last event it accepted.`, href: STREAMS_HREF, action: "Fix the stream" });
      continue;
    }
    if (s.consecutiveFailures > 0) {
      const since = s.lastDeliveredAt ?? s.createdAt;
      const long = t - since.getTime() >= BAD_HOURS * HOUR;
      const when = s.lastDeliveredAt ? `nothing has been delivered for ${ageText(t - s.lastDeliveredAt.getTime())}` : "it hasn't delivered anything yet";
      const waiting = s.waiting ? `; ${waitingText(s.waiting)} are waiting` : "";
      needs.push({ kind: "stream_failing", tone: long ? "bad" : "wait", title: `${s.name} is failing`, detail: `${plural(s.consecutiveFailures, "try")} in a row failed because ${streamErrorWords(s.lastError)}, and ${when}${waiting}. V19 keeps retrying from the same event, so nothing is skipped; send a test to check the fix.`, href: STREAMS_HREF, action: "Send a test" });
      continue;
    }
    if (s.waiting && s.oldestWaitingAt && t - s.oldestWaitingAt.getTime() > BEHIND_HOURS * HOUR) {
      const lag = t - s.oldestWaitingAt.getTime();
      needs.push({ kind: "stream_behind", tone: lag >= BAD_HOURS * HOUR ? "bad" : "wait", title: `${s.name} is ${ageText(lag)} behind`, detail: `${waitingText(s.waiting)} are waiting to be sent though its last tries succeeded. V19 sends up to 2,000 events every 5 minutes per stream, so a large backlog takes a while; if it doesn't shrink, look at the destination.`, href: STREAMS_HREF, action: "See streams" });
    }
  }

  if (r && r.retentionDays !== null) {
    if (r.lastRunStoppedBy === "not_streamed") {
      const behind = f.streams.filter((s) => s.enabled && (s.consecutiveFailures > 0 || (s.waiting ?? 0) > 0)).map((s) => s.name);
      const why = behind.length ? `${behind.join(", ")} ${behind.length === 1 ? "hasn't" : "haven't"} delivered it yet` : "no audit stream or sealed archive holds a copy yet";
      needs.push({ kind: "retention_waiting", tone: "wait", title: `Old history is kept past your ${r.retentionDays} days`, detail: `Retention removes a window only once a copy exists outside V19, and ${why}. Nothing is removed until then.`, href: behind.length ? STREAMS_HREF : RETENTION_HREF, action: behind.length ? "See streams" : "See retention" });
    } else if (r.lastRunStoppedBy === "signing_key_required") {
      needs.push({ kind: "retention_key", tone: "wait", title: "Retention is paused", detail: `History older than ${r.retentionDays} days is due for removal, but each removal must be signed with V19's audit signing key and it isn't available right now. Everything is kept meanwhile.`, href: RETENTION_HREF, action: "See retention" });
    }
    if (!r.requireStreamed && !f.streams.some((s) => s.enabled)) {
      needs.push({ kind: "no_outside_copy", tone: "wait", title: "Old history is removed with no copy outside V19", detail: `Retention removes history after ${r.retentionDays} days and "only after streaming" is off, while no audit stream is on. Add a stream or turn that setting back on if you need to keep a copy.`, href: STREAMS_HREF, action: "Add an audit stream" });
    }
  }

  for (const e of f.evidence ?? []) {
    if (!e.enabled) continue;
    const late = t - e.nextRunAt.getTime();
    if (late > EVIDENCE_LATE_HOURS * HOUR) {
      needs.push({ kind: "evidence_late", tone: "bad", title: `The evidence pack "${e.name}" is ${ageText(late)} late`, detail: "Scheduled packs are built every hour once a period ends, so the job isn't reaching this schedule. Use Deliver last period now to get the pack meanwhile; once the job runs again it delivers the late period on its own.", href: EVIDENCE_HREF, action: "Deliver it now" });
    } else if (e.lastStatus === "failed") {
      const why = deliveryErrorText(e.lastError) || "The pack couldn't be built.";
      needs.push({ kind: "evidence_failed", tone: "bad", title: `The last evidence pack "${e.name}" wasn't built`, detail: `${why} Nothing was kept for that period. Use Deliver last period now to try again.`, href: EVIDENCE_HREF, action: "Try again" });
    } else if (e.lastStatus === "stored" && e.destinationStream && e.lastError) {
      const gone = e.lastError === "stream_missing";
      needs.push({ kind: "evidence_not_in_bucket", tone: gone ? "bad" : "wait", title: `The last evidence pack "${e.name}" didn't reach ${e.destinationStream}`, detail: `${deliveryErrorText(e.lastError)} ${gone ? "Every later pack will stop there too until the schedule points at a bucket stream that is on." : "Download it here meanwhile, or fix the bucket and deliver it again."}`, href: gone ? STREAMS_HREF : EVIDENCE_HREF, action: gone ? "See streams" : "See the pack" });
    }
  }

  const order: Record<AthKind, number> = { sealing_stopped: 0, window_altered: 1, stream_off: 2, stream_failing: 3, stream_behind: 4, evidence_late: 5, evidence_failed: 6, evidence_not_in_bucket: 7, retention_waiting: 8, retention_key: 9, no_outside_copy: 10 };
  needs.sort((a, b) => (a.tone === b.tone ? order[a.kind] - order[b.kind] : a.tone === "bad" ? -1 : 1));
  const tone: AuditTrailScene["tone"] = needs.some((n) => n.tone === "bad") ? "bad" : needs.length ? "wait" : "ok";
  const headline = needs.length ? `${plural(needs.length, "audit trail problem")} to look at` : "Audit history is sealed and delivered";
  const on = f.streams.filter((s) => s.enabled).length;
  const subParts = [f.sealedThrough ? `Sealed through ${f.sealedThrough.toISOString().slice(0, 16).replace("T", " ")} UTC.` : "Nothing is sealed yet."];
  subParts.push(on ? `${plural(on, "audit stream")} on.` : "No audit stream is on.");
  subParts.push(r && r.retentionDays !== null ? `History is kept ${r.retentionDays} days.` : "All history is kept.");
  const packs = (f.evidence ?? []).filter((e) => e.enabled).length;
  if (packs) subParts.push(`${plural(packs, "evidence schedule")} on.`);
  return { tone, headline, sub: subParts.join(" "), needs };
}

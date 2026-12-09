/**
 * Borrowed time: privileged access drawn as loans of a higher role on one true-time rail. Each grant is
 * a line as long as the time it was given; the part after "now" is the time still left, and the line
 * stops where the role is taken back. Pure layout: no I/O, no clock of its own. Drawn by
 * borrowedTimeRender.ts, shared by the cockpit and the desktop app.
 */
import { buildCloseUp, closeUpSpan, type CloseUp, type CloseUpStepInput } from "../closeUp/closeUp";

/** The fields this picture reads from a grant (a subset of the privileged access service's view). */
export interface BtGrant {
  id: string; userId?: string; userLabel: string; role: string; reason?: string; ticket?: string | null; minutes: number; status: string; breakGlass: boolean;
  requestedAt: string; activatedAt?: string | null; expiresAt: string | null; endedAt?: string | null; needsReview: boolean;
  /** Read only by the close-up of one loan. */
  decidedByUserId?: string | null; decisionNote?: string | null; endReason?: string | null; reviewedAt?: string | null; reviewNote?: string | null;
}

export type BtKind = "open" | "pending" | "ran_out" | "ended_early" ;
export type BtTone = "none" | "ok" | "wait" | "bad";

export interface BtRow {
  id: string; who: string; role: string; kind: BtKind; tone: BtTone; breakGlass: boolean; needsReview: boolean; y: number;
  /** Where the loan starts, where "used" turns into "left" (open only), where it was cut (ended early), and where it stops. */
  x0: number; xNow: number | null; xCut: number | null; x1: number;
  /** True when the start is before the left edge of the rail, so the line runs off it. */
  clippedStart: boolean;
  note: string; detail: string;
}

export interface BtTick { x: number; label: string }

export interface BtScene {
  width: number; height: number; railX0: number; railX1: number; nowX: number; nowLabel: string;
  ticks: BtTick[]; rows: BtRow[]; hidden: number;
  open: number; pending: number; toReview: number;
  /** People who keep Admin or Owner all the time; null when the caller could not say. */
  standing: number | null; standingY: number;
  headline: string; sub: string;
}

export const BT_MAX_ROWS = 8;
const ROW_H = 44;
const TOP = 44;
const LABEL_W = 190;
const NOTE_W = 132;
const HOUR = 3_600_000;

const ROLE_LABEL: Record<string, string> = { admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer", owner: "Owner" };
export function btRoleLabel(role: string): string { return ROLE_LABEL[role] ?? role.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()); }

/** "22 min", "1 h 50 min", "3 h". */
export function btSpan(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60); const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function clock(d: Date, timeZone?: string): string {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) });
}

interface Loan { g: BtGrant; kind: BtKind; start: number; end: number; cut: number | null }

function toLoan(g: BtGrant, now: number): Loan | null {
  const expires = g.expiresAt ? Date.parse(g.expiresAt) : NaN;
  const span = Math.max(1, g.minutes) * 60_000;
  if (g.status === "pending") return { g, kind: "pending", start: now, end: now + span, cut: null };
  if (!Number.isFinite(expires)) return null; // denied, cancelled or lapsed before it ever started
  const activated = g.activatedAt ? Date.parse(g.activatedAt) : NaN;
  const start = Number.isFinite(activated) ? activated : expires - span;
  if (g.status === "active" && expires > now) return { g, kind: "open", start, end: expires, cut: null };
  if (g.status === "revoked") {
    const ended = g.endedAt ? Date.parse(g.endedAt) : NaN;
    if (Number.isFinite(ended) && ended < expires) return { g, kind: "ended_early", start, end: expires, cut: Math.max(start, ended) };
  }
  if (g.status === "active" || g.status === "expired" || g.status === "revoked") return { g, kind: "ran_out", start, end: expires, cut: null };
  return null;
}

export interface BtInput {
  grants: readonly BtGrant[]; now: Date; width: number;
  /** How far back the rail reaches, in hours. */
  hoursBack?: number;
  standing?: number | null;
  /** IANA zone for the hour labels; the viewer's own when absent. */
  timeZone?: string;
}

export function buildBorrowedTime(input: BtInput): BtScene {
  const now = input.now.getTime();
  const width = Math.max(520, Math.round(input.width));
  const back = Math.max(2, input.hoursBack ?? 10) * HOUR;
  const loans = input.grants.map((g) => toLoan(g, now)).filter((l): l is Loan => l !== null);
  const from = now - back;
  const shown = loans.filter((l) => l.kind === "open" || l.kind === "pending" || (l.cut ?? l.end) >= from)
    .sort((a, b) => (a.kind === "pending" ? 1 : 0) - (b.kind === "pending" ? 1 : 0) || a.start - b.start || a.g.id.localeCompare(b.g.id));
  // Keep the newest rows when there are too many: what is open now matters more than this morning.
  const rowsIn = shown.slice(-BT_MAX_ROWS);
  const furthest = Math.max(now + 2 * HOUR, ...rowsIn.map((l) => l.end));
  const to = Math.ceil((furthest - now) / HOUR) * HOUR + now;
  const railX0 = LABEL_W; const railX1 = width - NOTE_W;
  const tx = (t: number) => railX0 + ((Math.min(Math.max(t, from), to) - from) / (to - from)) * (railX1 - railX0);

  const hours = (to - from) / HOUR;
  const step = hours * 56 > railX1 - railX0 ? (hours * 28 > railX1 - railX0 ? 4 : 2) : 1;
  const ticks: BtTick[] = [];
  const first = new Date(from); first.setMinutes(0, 0, 0);
  for (let t = first.getTime() + (first.getTime() < from ? HOUR : 0), i = 0; t <= to; t += HOUR, i += 1) {
    if (i % step === 0 && Math.abs(tx(t) - tx(now)) > 30) ticks.push({ x: tx(t), label: clock(new Date(t), input.timeZone) });
  }

  const rows: BtRow[] = rowsIn.map((l, i) => {
    const { g } = l;
    const role = btRoleLabel(g.role);
    const base = { id: g.id, who: g.userLabel, role, breakGlass: g.breakGlass, needsReview: g.needsReview, y: TOP + i * ROW_H + ROW_H / 2, x0: tx(l.start), x1: tx(l.end), clippedStart: l.start < from };
    const why = [g.reason, g.ticket].filter(Boolean).join(" · ");
    if (l.kind === "pending") return { ...base, kind: l.kind, tone: "wait", xNow: null, xCut: null, note: "Needs an approver", detail: `Asks for ${role}, ${btSpan(l.end - l.start)}${why ? `. ${why}` : ""}` };
    if (l.kind === "open") return { ...base, kind: l.kind, tone: g.breakGlass ? "bad" : "ok", xNow: tx(now), xCut: null, note: `${btSpan(l.end - now)} left`, detail: `${role} until ${clock(new Date(l.end), input.timeZone)}${g.breakGlass ? ", break-glass" : ""}${why ? `. ${why}` : ""}` };
    const review = g.needsReview ? "Needs a review" : null;
    if (l.kind === "ended_early") return { ...base, kind: l.kind, tone: review ? "bad" : "none", xNow: null, xCut: tx(l.cut as number), note: review ?? `Given back after ${btSpan((l.cut as number) - l.start)}`, detail: `${role}, ended ${btSpan(l.end - (l.cut as number))} early${why ? `. ${why}` : ""}` };
    return { ...base, kind: l.kind, tone: review ? "bad" : "none", xNow: null, xCut: null, note: review ?? `Ran out at ${clock(new Date(l.end), input.timeZone)}`, detail: `${role} for ${btSpan(l.end - l.start)}${g.breakGlass ? ", break-glass" : ""}${why ? `. ${why}` : ""}` };
  });

  const open = loans.filter((l) => l.kind === "open").length;
  const pending = loans.filter((l) => l.kind === "pending").length;
  const toReview = input.grants.filter((g) => g.needsReview).length;
  const standing = input.standing === undefined ? null : input.standing;
  const standingY = TOP + Math.max(1, rows.length) * ROW_H + ROW_H / 2 + 8;
  const height = standing === null ? TOP + Math.max(1, rows.length) * ROW_H + 12 : standingY + ROW_H / 2 + 8;
  const soonest = loans.filter((l) => l.kind === "open").sort((a, b) => a.end - b.end)[0];
  const headline = open === 0 ? "Nobody is holding a higher role right now" : open === 1 ? "1 person is on a borrowed role" : `${open} people are on borrowed roles`;
  const sub = soonest ? `The next one ends by itself in ${btSpan(soonest.end - now)}.` : pending > 0 ? `${pending} ${pending === 1 ? "request is" : "requests are"} waiting for an approver.` : "Higher roles are lent for a limited time and taken back automatically.";
  return { width, height, railX0, railX1, nowX: tx(now), nowLabel: clock(input.now, input.timeZone), ticks, rows, hidden: shown.length - rowsIn.length, open, pending, toReview, standing, standingY, headline, sub };
}

/**
 * The close-up of one loan: every recorded moment of it to the second (asked, approved, ended, reviewed)
 * and the one step still to come when it is open. Names come from the grants the viewer can already see;
 * an approver who is not among them is "An approver". Null for a grant that never became a loan.
 */
export function btCloseUp(grants: readonly BtGrant[], id: string, now: Date, timeZone?: string): CloseUp | null {
  const g = grants.find((x) => x.id === id);
  if (!g) return null;
  const loan = toLoan(g, now.getTime());
  if (!loan) return null;
  const role = btRoleLabel(g.role);
  const nameOf = (userId: string | null | undefined) => (userId ? grants.find((x) => x.userId === userId)?.userLabel ?? null : null);
  const steps: CloseUpStepInput[] = [{ at: g.requestedAt, label: g.breakGlass ? `Took ${role} by break-glass` : `Asked for ${role}`, by: g.userLabel, note: g.reason || undefined, tone: g.breakGlass ? "bad" : "none" }];
  if (loan.kind === "pending") {
    steps.push({ label: "Waiting for an approver", note: "Nothing is lent until someone else approves.", tone: "wait", planned: true });
  } else {
    if (!g.breakGlass) steps.push({ at: g.activatedAt ?? null, label: "Approved, role lent", by: nameOf(g.decidedByUserId) ?? (g.decidedByUserId && g.decidedByUserId === g.userId ? g.userLabel : "An approver"), note: g.decisionNote || undefined, tone: "ok" });
    if (loan.kind === "open") steps.push({ at: g.expiresAt, label: "V19 takes the role back", by: "V19, by itself", planned: true });
    else if (loan.kind === "ended_early") steps.push({ at: g.endedAt ?? null, label: "Role given back early", note: g.endReason && g.endReason !== "ended early" && g.endReason !== "revoked" ? g.endReason : g.endReason === "revoked" ? "Ended by an admin." : undefined });
    else steps.push({ at: g.expiresAt, label: "V19 took the role back", by: "V19, by itself" });
    if (g.reviewedAt) steps.push({ at: g.reviewedAt, label: "Reviewed", note: g.reviewNote || undefined, tone: "ok" });
    else if (g.needsReview) steps.push({ label: "Review still owed", note: "A break-glass loan is closed only when someone reviews it.", tone: "bad", planned: true });
  }
  const used = loan.kind === "pending" ? null : Math.max(0, Math.min(now.getTime(), loan.cut ?? loan.end) - loan.start);
  return buildCloseUp({
    id: g.id, kicker: "One loan", title: `${g.userLabel} · ${role}`, tone: g.needsReview ? "bad" : loan.kind === "open" ? (g.breakGlass ? "bad" : "ok") : loan.kind === "pending" ? "wait" : "none",
    steps, now, timeZone,
    facts: [
      { label: "Lent for", value: closeUpSpan(Math.max(1, g.minutes) * 60_000) },
      used !== null && { label: loan.kind === "open" ? "Used so far" : "Held for", value: closeUpSpan(used) },
      loan.kind === "open" && { label: "Left", value: closeUpSpan(Math.max(0, loan.end - now.getTime())) },
      loan.kind === "ended_early" && { label: "Given back", value: `${closeUpSpan(loan.end - (loan.cut as number))} early` },
      !!g.ticket && { label: "Ticket", value: g.ticket as string },
      { label: "Record", value: g.id, mono: true },
    ],
  });
}

/** The one next step a viewer can take on a loan, straight from its close-up. */
export type BtStepKind = "give_back" | "cancel" | "review" | "decide" | "end";
export interface BtStep { kind: BtStepKind; label: string }

/**
 * What this viewer can do next about one loan, most urgent first: a break-glass loan someone else took is
 * reviewed before anything else, a request someone else made is decided, and an open loan is given back
 * (your own) or ended (an owner or admin, someone else's). Your own request can be cancelled. Null when
 * there is nothing for this viewer to do; the server still checks every rule when the step is taken.
 */
export function btNextStep(g: BtGrant, viewer: { userId: string; isAdmin: boolean } | null | undefined, now: Date): BtStep | null {
  if (!viewer) return null;
  const loan = toLoan(g, now.getTime());
  if (!loan) return null;
  const own = !!g.userId && g.userId === viewer.userId;
  if (own) {
    if (loan.kind === "open") return { kind: "give_back", label: "Give it back now" };
    if (loan.kind === "pending") return { kind: "cancel", label: "Cancel the request" };
    return null;
  }
  if (!viewer.isAdmin) return null;
  if (g.needsReview) return { kind: "review", label: "Review it" };
  if (loan.kind === "pending") return { kind: "decide", label: "Decide it" };
  if (loan.kind === "open") return { kind: "end", label: "End it now" };
  return null;
}

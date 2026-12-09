/**
 * Pure rules for asking the V19 Agent in chat to approve a deploy for you ("approve the payments deploy for
 * me once it's ready"). The Agent's tool `offer_approval_handoff` only finds the request and checks that it
 * could be handed over. It never creates the hand-off: it returns an offer, the desktop shows it as a card
 * with the six conditions and a reason box, and only the person's own press on "Hand it to the Agent" makes
 * the hand-off, through the same grant route as Deployments → Approvals. So nothing the model writes can
 * hand an approval over by itself.
 */
import {
  CONDITION_KEYS, CONDITION_TITLE, GRANT_REFUSAL_TEXT, STANDING_DEFAULT_MAX_FILES, STANDING_MAX_DAYS, STANDING_MAX_USES,
  requestGrantRefusal, standingGrantRefusal, type GrantRefusal, type RequestFacts,
} from "./handoffKernel";

export const HANDOFF_OFFER_TOOL = "offer_approval_handoff";
/** At most this many waiting requests are offered as choices when the person's words fit several. */
export const OFFER_MAX_CHOICES = 5;
/** Stands in for the reason while checking the grant rules: the person types the real reason on the card. */
const REASON_ON_CARD = "reason typed on the card";

export type OfferArgs =
  | { mode: "request"; requestId: string | null; query: string }
  | { mode: "standing"; environment: string; repository: string | null; days: number; maxUses: number };

/** Pure: read the model's arguments. Unknown keys are ignored; a standing offer needs an environment. */
export function parseOfferArgs(args: Record<string, unknown>): { ok: true; value: OfferArgs } | { ok: false; error: string } {
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  if (args.mode === "standing") {
    const environment = text(args.environment, 120);
    if (!environment) return { ok: false, error: "environment_required" };
    const days = args.days === undefined ? 1 : args.days;
    const maxUses = args.maxUses === undefined ? 5 : args.maxUses;
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > STANDING_MAX_DAYS) return { ok: false, error: "invalid_days" };
    if (typeof maxUses !== "number" || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > STANDING_MAX_USES) return { ok: false, error: "invalid_uses" };
    return { ok: true, value: { mode: "standing", environment, repository: text(args.repository, 200) || null, days, maxUses } };
  }
  if (args.mode !== undefined && args.mode !== "request") return { ok: false, error: "invalid_mode" };
  return { ok: true, value: { mode: "request", requestId: text(args.requestId, 80) || null, query: text(args.query, 200) } };
}

export interface OfferCandidate {
  id: string;
  environmentId: string;
  environmentName: string;
  repositoryFullName: string;
  commitSha: string;
  requestedBy: string;
  requesterName: string | null;
  kind: string;
  status: string;
  expiresAt: Date;
  approvals: ReadonlyArray<{ userId: string }>;
  freshTap: boolean;
  mayApprove: boolean;
  alreadyHanded: boolean;
}

/** Pure: does a candidate fit the person's words? Every word must appear in its environment, repository, commit or requester. */
export function candidateMatches(c: Pick<OfferCandidate, "environmentName" | "repositoryFullName" | "commitSha" | "requesterName">, query: string): boolean {
  const words = query.toLowerCase().split(/[\s,]+/).map((w) => w.replace(/^@/, "")).filter((w) => w.length > 1 && !STOP_WORDS.has(w));
  if (words.length === 0) return true;
  const hay = [c.environmentName, c.repositoryFullName, c.commitSha.slice(0, 12), c.requesterName ?? ""].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}
const STOP_WORDS = new Set(["the", "a", "an", "for", "me", "my", "to", "of", "deploy", "deploys", "deployment", "approve", "approval", "it", "this", "that", "once", "when", "ready", "please", "on", "in", "request"]);

/** Pure: may the person hand this candidate over? The reason is asked for on the card, so it isn't checked here. */
export function candidateRefusal(c: OfferCandidate, input: { switchOn: boolean; userId: string; now: Date }): GrantRefusal | null {
  const request: RequestFacts = { kind: c.kind, status: c.status, requestedBy: c.requestedBy, repositoryFullName: c.repositoryFullName, expiresAt: c.expiresAt, approvals: c.approvals };
  return requestGrantRefusal({ switchOn: input.switchOn, userId: input.userId, mayApprove: c.mayApprove, freshTap: c.freshTap, note: REASON_ON_CARD, request, alreadyHanded: c.alreadyHanded, now: input.now });
}

export const OFFER_CONDITIONS: readonly string[] = CONDITION_KEYS.map((k) => CONDITION_TITLE[k]);

export type HandoffOffer =
  | { kind: "approval_handoff_offer"; mode: "request"; requestId: string; environment: string; repositoryFullName: string; commit: string; requester: string | null; expiresAt: string; conditions: readonly string[]; message: string }
  | { kind: "approval_handoff_offer"; mode: "standing"; environmentId: string; environment: string; repositoryFullName: string | null; days: number; maxUses: number; maxFiles: number; conditions: readonly string[]; message: string }
  | { kind: "approval_handoff_choices"; choices: Array<{ requestId: string; line: string }>; message: string }
  | { kind: "approval_handoff_refused"; reason: GrantRefusal | "nothing_waiting" | "no_match"; message: string };

const requestLine = (c: OfferCandidate) => `${c.repositoryFullName}@${c.commitSha.slice(0, 7)} to ${c.environmentName}${c.requesterName ? `, requested by ${c.requesterName}` : ""}`;
const CARD_NOTE = "Nothing is handed over until you add a reason and press Hand it to the Agent on the card.";

/** Pure: turn the waiting requests into the one offer, a short list to pick from, or a plain refusal. */
export function requestOffer(candidates: readonly OfferCandidate[], args: { requestId: string | null; query: string }, ctx: { switchOn: boolean; userId: string; now: Date }): HandoffOffer {
  if (!ctx.switchOn) return { kind: "approval_handoff_refused", reason: "handoffs_off", message: GRANT_REFUSAL_TEXT.handoffs_off };
  const byId = args.requestId ? candidates.filter((c) => c.id === args.requestId) : [];
  if (args.requestId && byId.length === 0) return { kind: "approval_handoff_refused", reason: "request_not_found", message: GRANT_REFUSAL_TEXT.request_not_found };
  const fits = byId.length ? byId : candidates.filter((c) => candidateMatches(c, args.query));
  if (fits.length === 0) {
    return candidates.length === 0
      ? { kind: "approval_handoff_refused", reason: "nothing_waiting", message: "No deploy is waiting for an approval in this workspace right now." }
      : { kind: "approval_handoff_refused", reason: "no_match", message: "No waiting deploy matches that. Name the environment, repository or commit." };
  }
  const open = fits.filter((c) => candidateRefusal(c, ctx) === null);
  if (open.length === 0) {
    const reason = candidateRefusal(fits[0], ctx)!;
    return { kind: "approval_handoff_refused", reason, message: fits.length === 1 ? GRANT_REFUSAL_TEXT[reason] : `None of the ${fits.length} waiting deploys that match can be handed over by you. The first: ${GRANT_REFUSAL_TEXT[reason]}` };
  }
  if (open.length > 1) {
    return { kind: "approval_handoff_choices", choices: open.slice(0, OFFER_MAX_CHOICES).map((c) => ({ requestId: c.id, line: requestLine(c) })), message: `${open.length} waiting deploys fit. Ask which one, then offer it by its requestId.` };
  }
  const c = open[0];
  return {
    kind: "approval_handoff_offer", mode: "request", requestId: c.id, environment: c.environmentName, repositoryFullName: c.repositoryFullName,
    commit: c.commitSha.slice(0, 12), requester: c.requesterName, expiresAt: c.expiresAt.toISOString(), conditions: OFFER_CONDITIONS,
    message: `Offered: the Agent would approve ${requestLine(c)} as this person once all six conditions hold. ${CARD_NOTE}`,
  };
}

/** Pure: a standing hand-off for one environment, checked with the same rules the grant uses. */
export function standingOffer(env: { id: string; name: string; freshTap: boolean } | null, args: { repository: string | null; days: number; maxUses: number }, ctx: { switchOn: boolean; mayApprove: boolean }): HandoffOffer {
  const refusal = standingGrantRefusal({ switchOn: ctx.switchOn, environmentFound: !!env, mayApprove: ctx.mayApprove, freshTap: !!env?.freshTap, note: REASON_ON_CARD, days: args.days, maxUses: args.maxUses, maxFiles: STANDING_DEFAULT_MAX_FILES });
  if (refusal || !env) { const r = refusal ?? "environment_not_found"; return { kind: "approval_handoff_refused", reason: r, message: GRANT_REFUSAL_TEXT[r] }; }
  return {
    kind: "approval_handoff_offer", mode: "standing", environmentId: env.id, environment: env.name, repositoryFullName: args.repository,
    days: args.days, maxUses: args.maxUses, maxFiles: STANDING_DEFAULT_MAX_FILES, conditions: OFFER_CONDITIONS,
    message: `Offered: for ${args.days} day${args.days === 1 ? "" : "s"}, the Agent would approve up to ${args.maxUses} deploy${args.maxUses === 1 ? "" : "s"} to ${env.name}${args.repository ? ` of ${args.repository}` : ""} that someone else requests, each only once all six conditions hold, at most ${STANDING_DEFAULT_MAX_FILES} changed files and no database migrations. ${CARD_NOTE}`,
  };
}

/** Pure: is this a valid offer the desktop may show as a card? Anything else shows nothing. */
export function readOffer(result: unknown): Extract<HandoffOffer, { kind: "approval_handoff_offer" }> | null {
  const r = result && typeof result === "object" ? result as Record<string, unknown> : null;
  if (r?.kind !== "approval_handoff_offer") return null;
  if (r.mode === "request" && typeof r.requestId === "string" && r.requestId && typeof r.environment === "string" && typeof r.repositoryFullName === "string" && typeof r.commit === "string") return r as never;
  if (r.mode === "standing" && typeof r.environmentId === "string" && r.environmentId && typeof r.environment === "string" && Number.isInteger(r.days) && Number.isInteger(r.maxUses) && Number.isInteger(r.maxFiles)) return r as never;
  return null;
}

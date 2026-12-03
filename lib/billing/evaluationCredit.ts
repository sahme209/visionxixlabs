/**
 * Self-serve company evaluation (decided 2026-12-02 under the owner's standing "take the
 * recommended option" rule; replaces the earlier "Talk to us" enterprise evaluation, since sales
 * is fully self-serve). Pure rules and constants.
 *
 * An owner or admin starts it with one click. The workspace gets $100 of AI credit that expires
 * after 60 days. It needs a verified company email (no personal mail), and each company email
 * domain can start one evaluation, in one workspace, ever. Deployments, users and governance are
 * free anyway; the credit lets an evaluating team try the AI features at no cost.
 */
export const EVALUATION = {
  grantCents: 10_000,
  days: 60,
  sku: "evaluation_credit",
  idempotencyKey: "evaluation",
  /** Safety valve: at most this many evaluations start per UTC day across all workspaces. */
  dailyCap: 25,
} as const;

export const evaluationGrantedBy = (domain: string) => `system:evaluation:${domain}`;

export type EvaluationDecision =
  | { start: true; cents: number; expiresAt: Date }
  | { start: false; reason: "already_started" | "no_company_domain" | "domain_used_elsewhere" | "daily_limit_reached" };

export function decideEvaluation(input: {
  domain: string | null;
  alreadyStartedHere: boolean;
  domainUsedElsewhere: boolean;
  startedToday: number;
  now: Date;
}): EvaluationDecision {
  if (input.alreadyStartedHere) return { start: false, reason: "already_started" };
  if (!input.domain) return { start: false, reason: "no_company_domain" };
  if (input.domainUsedElsewhere) return { start: false, reason: "domain_used_elsewhere" };
  if (input.startedToday >= EVALUATION.dailyCap) return { start: false, reason: "daily_limit_reached" };
  return { start: true, cents: EVALUATION.grantCents, expiresAt: new Date(input.now.getTime() + EVALUATION.days * 86_400_000) };
}

export const EVALUATION_REFUSAL: Record<Exclude<EvaluationDecision, { start: true }>["reason"], string> = {
  already_started: "This workspace has already started its evaluation.",
  no_company_domain: "An evaluation needs a verified company email address. Personal email addresses (Gmail, Outlook and similar) can't start one.",
  domain_used_elsewhere: "Your company has already started an evaluation in another workspace. Ask its owner to invite you there.",
  daily_limit_reached: "Today's evaluations are all taken. Try again tomorrow.",
};

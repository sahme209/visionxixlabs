/**
 * V19 Support agent — one conversation turn.
 *
 * Classify the message, take the one action the policy allows for that intent
 * through injected tools, and answer with a reply that states only what
 * happened. All I/O comes through `SupportDeps`, so the whole decision path is
 * unit-tested with fakes. The model is optional and may only reword the reply.
 *
 * Identity: a signed-in chat uses the session account. Email and the contact
 * form carry an unverified address, so V19 Support only does things that are
 * safe if that address was forged: links and confirmations always go to the
 * address stored on the V19 account, never to whoever wrote in, and nothing
 * about an account is revealed in the reply.
 */
import {
  asksForHuman, asksIfHuman, buildPolishPrompt, acceptPolish, classifySupportIntent, finalizeReply, privacyRequestKind,
  type SupportChannel, type SupportIntent,
} from "./kernel";
import { autoRefundCapCents, autoRefundsEnabled, decideRefund, missingDmcaElements, type EscalationReason, type RefundFacts } from "./policy";
import { composeReply, formatUsd, type SupportOutcome } from "./replies";
import { describeBilling, type SupportBillingFacts } from "./billingSummary";
import { LINK_SENDING_INTENTS, MAX_LINKS_PER_CONVERSATION, resolveFollowUp, type PreviousTurn } from "./followUp";

export interface SupportAccount {
  userId: string;
  email: string;
  name: string | null;
  hasPassword: boolean;
  emailVerified: boolean;
  memberships: { organizationId: string; role: string }[];
}

export interface RefundCandidate {
  organizationId: string;
  facts: Omit<RefundFacts, "requesterRole" | "now" | "capCents">;
}

export interface SupportDeps {
  now(): Date;
  findAccount(email: string): Promise<SupportAccount | null>;
  sendPasswordReset(account: SupportAccount): Promise<boolean>;
  resendVerification(account: SupportAccount): Promise<boolean>;
  /** Latest refundable-looking purchase across workspaces the account owns or administers. */
  refundCandidate(account: SupportAccount): Promise<RefundCandidate | null>;
  issueRefundConfirmation(input: { account: SupportAccount; organizationId: string; purchaseId: string; amountCents: number; leadId: string; channel: SupportChannel }): Promise<{ token: string } | null>;
  statusProblems(): Promise<{ overall: string; problems: string[] } | null>;
  docsAnswer(question: string): { answered: boolean; answer: string; sources: { title: string; href: string }[] };
  recordBug(input: { leadId: string; text: string }): Promise<void>;
  /** Email a copy of the account's personal data to the address on the account (never anyone else). */
  sendDataExport(account: SupportAccount): Promise<"sent" | "recently_sent" | "failed">;
  /** Billing plan facts for workspaces the account owns or administers (never card or invoice details). */
  billingFacts?(account: SupportAccount): Promise<SupportBillingFacts[] | null>;
  notifyFounder(input: { reason: EscalationReason; leadId: string; customerEmail: string; channel: SupportChannel; subject: string; text: string; detail?: string }): Promise<void>;
  polish?(prompt: { system: string; user: string }): Promise<string | null>;
}

export interface SupportConversationState {
  humanAsks: number;
  needsDetailCount: number;
  /** Password-reset and verification links sent in this conversation. */
  linksSent?: number;
}

export interface SupportTurnInput {
  channel: SupportChannel;
  leadId: string;
  /** Address the message came from (unverified on email and the contact form). */
  fromEmail: string;
  fromName: string | null;
  subject: string;
  text: string;
  /** Present only for a signed-in chat: the session's own account email. */
  sessionEmail: string | null;
  state: SupportConversationState;
  /** The previous turn of this conversation, so a short follow-up keeps its topic. */
  previous?: PreviousTurn | null;
}

export type SupportTurnStatus = "resolved" | "needs_info" | "escalated" | "awaiting_confirmation" | "ignored";

export interface SupportTurnResult {
  intent: SupportIntent;
  status: SupportTurnStatus;
  outcome: SupportOutcome["kind"] | null;
  escalation: EscalationReason | null;
  subject: string | null;
  reply: string | null;
  /** Plain-language log of what V19 Support did, for the audit trail. */
  actions: string[];
  /** Chat only: a refund the signed-in owner can confirm with one button. */
  refundConfirm: { token: string; amount: string } | null;
  aiReworded: boolean;
  state: SupportConversationState;
  /** Live problems V19 Support reported in a status answer; the conversation is followed up when they clear. */
  incidentProblems?: string[];
  /** A how-to question the documentation could not answer (a knowledge gap for the founder console). */
  docsGap?: string;
}

export async function runSupportTurn(input: SupportTurnInput, deps: SupportDeps): Promise<SupportTurnResult> {
  const actions: string[] = [];
  const state = { ...input.state };
  const followUp = resolveFollowUp({ intent: classifySupportIntent(input.subject, input.text), subject: input.subject, text: input.text, previous: input.previous ?? null });
  const intent = followUp.intent;
  const disclose = asksIfHuman(input.text);
  let escalation: EscalationReason | null = null;
  let refundConfirm: SupportTurnResult["refundConfirm"] = null;
  let status: SupportTurnStatus = "resolved";
  let incidentProblems: string[] | undefined;
  let docsGap: string | undefined;

  const escalate = async (reason: EscalationReason, detail?: string) => {
    escalation = reason;
    status = "escalated";
    actions.push(`Passed to the founder: ${reason}${detail ? ` (${detail})` : ""}.`);
    await deps.notifyFounder({ reason, leadId: input.leadId, customerEmail: input.fromEmail, channel: input.channel, subject: input.subject, text: input.text, detail });
  };

  if (intent === "spam") {
    return { intent, status: "ignored", outcome: null, escalation: null, subject: null, reply: null, actions: ["Marked as unsolicited sales message; no reply sent."], refundConfirm: null, aiReworded: false, state };
  }

  // Identity for account actions: the session account in a signed-in chat, otherwise the
  // account registered to the sending address. Anonymous chat has no account actions.
  // Anonymous chat behaves like email: links go only to the address stored on the account.
  const verifiedSession = input.channel === "chat" && Boolean(input.sessionEmail);
  const accountEmail = verifiedSession ? input.sessionEmail : input.fromEmail;
  const account = accountEmail ? await deps.findAccount(accountEmail) : null;

  let outcome: SupportOutcome;
  if (asksForHuman(input.text) && !disclose) state.humanAsks += 1;

  if (state.humanAsks >= 2 && !["legal", "dmca", "security_report", "abuse_report", "privacy_request"].includes(intent)) {
    await escalate("human_requested_twice");
    outcome = { kind: "escalated", reason: "human_requested_twice" };
  } else {
    if (followUp.carried) actions.push(`Read the message as a follow-up to the previous ${intent.replace(/_/g, " ")} question.`);
    outcome = LINK_SENDING_INTENTS.has(intent) && (state.linksSent ?? 0) >= MAX_LINKS_PER_CONVERSATION
      ? await linksExhausted()
      : await handleIntent(intent);
  }

  /** Two links already went out in this conversation and the customer still can't get in: a person takes over. */
  async function linksExhausted(): Promise<SupportOutcome> {
    actions.push(`Did not send another link: ${MAX_LINKS_PER_CONVERSATION} were already sent in this conversation.`);
    await escalate("unresolved_after_followups", `${MAX_LINKS_PER_CONVERSATION} ${intent === "password_reset" ? "password reset" : "verification"} links sent and the customer still can't get in`);
    return { kind: "escalated", reason: "unresolved_after_followups" };
  }

  async function handleIntent(i: SupportIntent): Promise<SupportOutcome> {
    switch (i) {
      case "spam":
      case "thanks":
        return { kind: "thanks" };
      case "legal":
        await escalate("legal");
        return { kind: "escalated", reason: "legal" };
      case "dmca": {
        const missing = missingDmcaElements(`${input.subject}\n${input.text}`);
        if (missing.length) { status = "needs_info"; actions.push(`Asked for ${missing.length} missing DMCA notice element(s).`); return { kind: "dmca_incomplete", missing }; }
        await escalate("dmca_notice");
        return { kind: "escalated", reason: "dmca_notice" };
      }
      case "security_report":
        await escalate("security_report");
        return { kind: "escalated", reason: "security_report" };
      case "abuse_report":
        await escalate("abuse_report");
        return { kind: "escalated", reason: "abuse_report" };
      case "privacy_request": {
        if (privacyRequestKind(`${input.subject}\n${input.text}`) !== "export") {
          await escalate("privacy_request", account ? "sender matches a V19 account" : "sender has no V19 account");
          return { kind: "escalated", reason: "privacy_request" };
        }
        if (!account) { actions.push("No V19 account for the address; sent the neutral data-copy reply."); return { kind: "data_export_neutral" }; }
        const sent = await deps.sendDataExport(account);
        if (sent === "failed") {
          await escalate("privacy_request", "automatic data copy could not be sent");
          return { kind: "escalated", reason: "privacy_request" };
        }
        actions.push(sent === "sent" ? "Emailed a copy of the account's personal data to the account's address." : "A data copy was already sent in the last 24 hours; did not send another.");
        // Anonymous chat shows the reply to whoever typed the address, so it gets the same neutral answer.
        if (input.channel === "chat" && !verifiedSession) return { kind: "data_export_neutral" };
        return sent === "sent" ? { kind: "data_export_sent" } : { kind: "data_export_recent" };
      }
      case "mfa_lockout": {
        const noCodes = /\b(no|lost|don'?t have|without)\b.{0,30}\brecovery codes?\b/i.test(input.text);
        if (noCodes) { await escalate("account_security", "no recovery codes"); return { kind: "mfa_recovery_steps", escalated: true }; }
        actions.push("Explained sign-in with a recovery code.");
        return { kind: "mfa_recovery_steps", escalated: false };
      }
      case "password_reset": {
        if (!account?.hasPassword) { actions.push("No password account for the address; sent the neutral reply."); return { kind: "account_not_found_neutral", topic: "password" }; }
        const sent = await deps.sendPasswordReset(account);
        if (sent) state.linksSent = (state.linksSent ?? 0) + 1;
        actions.push(sent ? "Sent a password reset link to the account's email address." : "Password reset email could not be sent.");
        return sent ? { kind: "password_reset_sent" } : { kind: "password_reset_unavailable" };
      }
      case "email_verification": {
        if (!account?.hasPassword) { actions.push("No password account for the address; sent the neutral reply."); return { kind: "account_not_found_neutral", topic: "verification" }; }
        if (account.emailVerified) { actions.push("Checked: email already verified."); return { kind: "already_verified" }; }
        const sent = await deps.resendVerification(account);
        if (sent) state.linksSent = (state.linksSent ?? 0) + 1;
        actions.push(sent ? "Sent a fresh verification link." : "Verification email could not be sent.");
        return sent ? { kind: "verification_resent" } : { kind: "account_not_found_neutral", topic: "verification" };
      }
      case "access_role":
        actions.push("Explained how to request a role from workspace admins.");
        return { kind: "access_role_steps", signedIn: Boolean(input.sessionEmail) };
      case "refund_request":
        return refund();
      case "cancel_subscription": {
        const summary = await billingSummary();
        actions.push("Explained how to cancel in the billing portal.");
        return { kind: "cancel_steps", portalUrl: null, summary };
      }
      case "billing_question": {
        const summary = await billingSummary();
        actions.push("Explained where invoices, receipts and card details are.");
        return { kind: "billing_steps", portalUrl: null, summary };
      }
      case "incident_status": {
        const s = await deps.statusProblems();
        actions.push("Checked live service status.");
        if (s?.problems.length) {
          incidentProblems = s.problems.slice(0, 10);
          actions.push("Will email a follow-up when the problem clears.");
        }
        return { kind: "status_report", overall: s?.overall ?? "unknown", problems: s?.problems ?? [] };
      }
      case "vendor_questionnaire":
        actions.push("Sent the self-serve vendor and security pack.");
        return { kind: "vendor_pack" };
      case "sales_custom":
        actions.push("Explained self-serve buying.");
        return { kind: "self_serve_sales" };
      case "pricing":
        actions.push("Pointed to published plans.");
        return { kind: "pricing_info" };
      case "bug_report":
        await deps.recordBug({ leadId: input.leadId, text: input.text });
        actions.push("Logged the bug report for the product team.");
        return { kind: "bug_logged" };
      case "download_help":
        actions.push("Sent download and install help.");
        return { kind: "download_help" };
      case "how_to": {
        const a = deps.docsAnswer(followUp.docsQuery);
        if (a.answered) { actions.push("Answered from the V19 documentation."); return { kind: "docs_answer", answer: a.answer, sources: a.sources }; }
        docsGap = followUp.docsQuery.slice(0, 300);
        if (state.needsDetailCount >= 2) { await escalate("unresolved_after_followups"); return { kind: "escalated", reason: "unresolved_after_followups" }; }
        state.needsDetailCount += 1;
        status = "needs_info";
        actions.push("Asked for the exact screen, action and error.");
        return { kind: "needs_detail" };
      }
    }
  }

  /**
   * The account's own billing state, read only where the answer reaches the account holder:
   * an email or contact-form reply goes to the address on the account, and a chat must be signed in.
   * An anonymous chat could be anyone typing someone else's address, so it gets no account facts.
   */
  async function billingSummary(): Promise<string | null> {
    if (!account || !deps.billingFacts) return null;
    if (input.channel === "chat" && !verifiedSession) return null;
    if (!account.memberships.some((m) => m.role === "owner" || m.role === "admin")) return null;
    try {
      const facts = await deps.billingFacts(account);
      const summary = facts ? describeBilling(facts, deps.now()) : null;
      if (summary) actions.push("Read the plan and payment status of the requester's workspaces.");
      return summary;
    } catch {
      return null;
    }
  }

  async function refund(): Promise<SupportOutcome> {
    if (!account) { actions.push("No V19 account for the address."); return { kind: "refund_no_purchase" }; }
    const adminOrgs = account.memberships.filter((m) => m.role === "owner" || m.role === "admin");
    if (adminOrgs.length === 0) { actions.push("Requester is not an owner or admin of any workspace."); return account.memberships.length ? { kind: "refund_needs_owner" } : { kind: "refund_no_purchase" }; }
    const candidate = await deps.refundCandidate(account);
    if (!candidate) { actions.push("No credit purchase found on the requester's workspaces."); return { kind: "refund_no_purchase" }; }
    const role = adminOrgs.find((m) => m.organizationId === candidate.organizationId)?.role ?? null;
    const decision = decideRefund({ ...candidate.facts, requesterRole: role, now: deps.now(), capCents: autoRefundCapCents() });
    if (decision.kind === "not_allowed") { actions.push(`Refund not allowed: ${decision.reason}.`); return decision.reason === "no_purchase_found" ? { kind: "refund_no_purchase" } : { kind: "refund_needs_owner" }; }
    if (decision.kind === "escalate") {
      await escalate("refund_outside_policy", `${decision.reason}; recommendation: ${decision.recommendation}; purchase ${candidate.facts.purchase?.id ?? "?"}`);
      return { kind: "refund_escalated", reason: decision.reason };
    }
    if (!autoRefundsEnabled()) { await escalate("refund_outside_policy", "automatic refunds switched off"); return { kind: "refunds_paused" }; }
    const amount = formatUsd(decision.amountCents);
    const confirm = await deps.issueRefundConfirmation({ account, organizationId: candidate.organizationId, purchaseId: decision.purchaseId, amountCents: decision.amountCents, leadId: input.leadId, channel: verifiedSession ? "chat" : "email" });
    if (!confirm) { await escalate("refund_outside_policy", "confirmation could not be issued"); return { kind: "refunds_paused" }; }
    status = "awaiting_confirmation";
    if (verifiedSession) refundConfirm = { token: confirm.token, amount };
    actions.push(verifiedSession ? `Offered an in-policy refund of ${amount} for one-click confirmation.` : `Sent a refund confirmation link for ${amount} to the account's email address.`);
    return { kind: "refund_confirmation_sent", amount, channel: verifiedSession ? "chat" : "email" };
  }

  const composed = composeReply(outcome);
  let body = composed.body;
  let aiReworded = false;
  if (deps.polish && outcome.kind !== "dmca_incomplete" && outcome.kind !== "vendor_pack") {
    try {
      const polished = await deps.polish(buildPolishPrompt({ customerMessage: input.text, draft: composed.body, requiredFacts: composed.requiredFacts }));
      const accepted = acceptPolish(composed.body, polished, composed.requiredFacts);
      aiReworded = accepted !== composed.body;
      body = accepted;
    } catch { /* rewording is optional; the template stands */ }
  }
  const reply = finalizeReply({ body, greetingName: input.fromName, disclose });
  return {
    intent, status, outcome: outcome.kind, escalation, subject: composed.subject, reply, actions, refundConfirm, aiReworded, state,
    ...(incidentProblems ? { incidentProblems } : {}), ...(docsGap ? { docsGap } : {}),
  };
}

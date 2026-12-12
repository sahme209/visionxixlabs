/**
 * V19 Support reply templates. Pure; no I/O.
 *
 * Each outcome is something the agent actually did or verified. A template only
 * states facts carried in its outcome, so a reply can never claim an action that
 * did not happen. `requiredFacts` are strings an optional AI rewording must keep
 * verbatim (links, amounts), or the template text is sent unchanged.
 */
import { ESCALATION_LABEL, REFUND_WINDOW_DAYS, type EscalationReason, type RefundEscalationReason } from "./policy";

export const SITE = "https://visionxixlabs.com";

export type SupportOutcome =
  | { kind: "password_reset_sent" }
  | { kind: "password_reset_unavailable" }
  | { kind: "verification_resent" }
  | { kind: "already_verified" }
  | { kind: "account_not_found_neutral"; topic: "password" | "verification" }
  | { kind: "mfa_recovery_steps"; escalated: boolean }
  | { kind: "access_role_steps"; signedIn: boolean }
  | { kind: "refund_confirmation_sent"; amount: string; channel: "email" | "chat" }
  | { kind: "refund_done"; amount: string }
  | { kind: "refund_needs_owner" }
  | { kind: "refund_no_purchase" }
  | { kind: "refund_escalated"; reason: RefundEscalationReason }
  | { kind: "refunds_paused" }
  | { kind: "cancel_steps"; portalUrl: string | null; summary?: string | null }
  | { kind: "billing_steps"; portalUrl: string | null; summary: string | null }
  | { kind: "status_report"; overall: string; problems: string[] }
  | { kind: "vendor_pack" }
  | { kind: "self_serve_sales" }
  | { kind: "pricing_info" }
  | { kind: "bug_logged" }
  | { kind: "download_help" }
  | { kind: "docs_answer"; answer: string; sources: { title: string; href: string }[] }
  | { kind: "needs_detail" }
  | { kind: "dmca_incomplete"; missing: string[] }
  | { kind: "data_export_sent" }
  | { kind: "data_export_recent" }
  | { kind: "data_export_neutral" }
  | { kind: "escalated"; reason: EscalationReason }
  | { kind: "thanks" }
  | { kind: "incident_resolved"; problems: string[] }
  | { kind: "rating_thanks" };

export interface ComposedReply { subject: string; body: string; requiredFacts: string[] }

const link = (path: string) => `${SITE}${path}`;
/** Where owners and admins open the secure billing portal (Usage & billing → Invoices → Manage billing). */
const BILLING_PAGE = "/control/usage-billing?tab=invoices";

export function composeReply(o: SupportOutcome): ComposedReply {
  switch (o.kind) {
    case "password_reset_sent":
      return r("Resetting your V19 password", `I've just sent a password reset link to the email address on your V19 account. It works once and expires in 1 hour. If it isn't in your inbox in a few minutes, check spam, or request another one at ${link("/auth/reset-password")}.`, [link("/auth/reset-password")]);
    case "password_reset_unavailable":
      return r("Resetting your V19 password", `I tried to send you a reset link, but our email delivery isn't available right this moment. Please request one yourself at ${link("/auth/reset-password")} in a little while; nothing on your account has changed.`, [link("/auth/reset-password")]);
    case "account_not_found_neutral":
      return o.topic === "password"
        ? r("Resetting your V19 password", `If there's a V19 account that signs in with a password at this email address, a reset link is on its way. If you usually sign in with Google, GitHub or GitLab, use that button on ${link("/auth/signin")} instead; there's no separate V19 password for those accounts.`, [link("/auth/signin")])
        : r("Your V19 verification email", `If there's an unverified V19 account at this email address, a fresh verification link is on its way. If you sign in with Google, GitHub or GitLab, your email is already verified by them and you can sign in at ${link("/auth/signin")}.`, [link("/auth/signin")]);
    case "verification_resent":
      return r("Your V19 verification email", "I've sent a fresh verification link to your V19 email address. It expires in 24 hours. If it doesn't arrive, check spam or any filter that holds mail from new senders.", []);
    case "already_verified":
      return r("Your V19 verification email", `Good news: your email address is already verified, so you can sign in straight away at ${link("/auth/signin")}. If signing in fails, reply with the exact message you see.`, [link("/auth/signin")]);
    case "mfa_recovery_steps":
      return r("Getting back into V19 without your authenticator", [
        "When you turned on two-step sign-in, V19 gave you a set of one-use recovery codes. On the sign-in screen, enter one of those codes instead of the 6-digit code, then set up your authenticator again from your account settings.",
        o.escalated
          ? "If you don't have a recovery code, removing two-step sign-in needs an identity check by a person on our team, because doing it for the wrong person would hand over your account. I've passed your request to them."
          : "If you don't have a recovery code, reply and say so, and I'll pass it to a person on our team for an identity check.",
      ].join("\n\n"), []);
    case "access_role_steps":
      return r("Getting the access you need in V19", o.signedIn
        ? `Roles in a workspace are decided by that workspace's owners and admins, so I can't change them myself. You can ask for a role in one click: open Ask V19 in the app and ask for access, or go to ${link("/control/members")}. Your admins will see the request there.`
        : `Roles in a workspace are decided by that workspace's owners and admins, so I can't change them myself. Once you're signed in, ask Ask V19 for access, or ask an admin to change your role on ${link("/control/members")}.`, [link("/control/members")]);
    case "refund_confirmation_sent":
      return r("Your V19 refund", o.channel === "email"
        ? `Your purchase qualifies for a full refund of ${o.amount} under our refund policy (unused prepaid credit, within ${REFUND_WINDOW_DAYS} days). To make sure it's really you, I've sent a confirmation link to the owner's email address on the workspace. Once it's confirmed, the refund goes back to the original card and the credit from that pack is removed.`
        : `Your purchase qualifies for a full refund of ${o.amount} under our refund policy (unused prepaid credit, within ${REFUND_WINDOW_DAYS} days). Press Confirm refund below and it goes back to the original card; the credit from that pack is removed.`, [o.amount]);
    case "refund_done":
      return r("Your V19 refund", `Done: I've refunded ${o.amount} to the original card. Banks usually show it within 5 to 10 business days, depending on your card issuer. The AI credit from that pack has been removed from the workspace.`, [o.amount]);
    case "refund_needs_owner":
      return r("Your V19 refund", "Refunds can only be requested by an owner or admin of the workspace that bought the credit. Please ask one of them to write to us from the email address on their V19 account, or to ask in the app.", []);
    case "refund_no_purchase":
      return r("Your V19 refund", `I couldn't find a credit purchase on a workspace you own or administer. If you paid from a different email address, write to us from that one. An owner or admin can see every receipt in Usage & billing → Invoices: ${link(BILLING_PAGE)}.`, [link(BILLING_PAGE)]);
    case "refund_escalated":
      return r("Your V19 refund", `${refundEscalationText(o.reason)} I've passed your request, with the purchase details, to a person on our team who decides refunds outside the automatic policy. They'll reply to you by email.`, []);
    case "refunds_paused":
      return r("Your V19 refund", "Automatic refunds are switched off at the moment, so I've passed your request to a person on our team. They'll reply to you by email.", []);
    case "cancel_steps":
      return r("Cancelling your V19 plan", [
        o.summary ?? null,
        o.portalUrl
          ? `You can cancel any time in the billing portal: ${o.portalUrl}. The link is just for you and expires soon. After cancelling, the workspace keeps its paid features until the end of the period you've paid for, and your data stays exportable.`
          : `Any workspace owner or admin can cancel any time: sign in, open Usage & billing → Invoices at ${link(BILLING_PAGE)} and choose Manage billing. The workspace keeps its paid features until the end of the period already paid for, and your data stays exportable.`,
      ].filter(Boolean).join("\n\n"), o.portalUrl ? [o.portalUrl] : [link(BILLING_PAGE)]);
    case "billing_steps":
      return r("Your V19 billing", [
        o.summary,
        o.portalUrl
          ? `Your invoices, receipts and card details are in the billing portal: ${o.portalUrl}. The link is just for you and expires soon.`
          : `Invoices, receipts and card details are in the billing portal: sign in as a workspace owner or admin, open Usage & billing → Invoices at ${link(BILLING_PAGE)} and choose Manage billing.`,
      ].filter(Boolean).join("\n\n"), o.portalUrl ? [o.portalUrl] : [link(BILLING_PAGE)]);
    case "status_report":
      return r("V19 service status", o.problems.length === 0
        ? `I've just checked, and every V19 service is reporting operational right now. Live status is always at ${link("/status")}. If something still isn't working for you, reply with the page you were on and the exact error, and I'll dig in.`
        : `I've just checked: ${o.problems.join("; ")}. You can follow updates live at ${link("/status")}. Your data is safe; this affects availability, not what's stored.`, [link("/status")]);
    case "vendor_pack":
      return r("V19 vendor and security information", [
        "Happy to help with your vendor review. Everything is self-serve:",
        `• Security and trust overview: ${link("/trust")}`,
        `• Completed security questionnaire (CSV): ${link("/trust/security-questionnaire.csv")}`,
        `• SOC 2 self-assessment (our own assessment, not an audit report): ${link("/trust/soc2-self-assessment.csv")}`,
        `• Security policies (version 1, adopted December 1, 2026): ${link("/trust/policies/all")}`,
        `• Data processing agreement template and subprocessor list: ${link("/trust/dpa")} and ${link("/trust#subprocessors")}`,
        `• Terms of service and privacy policy: ${link("/terms")} and ${link("/privacy")}`,
        "We haven't had a third-party SOC 2 audit, so there's no SOC 2 report to share. If you need the DPA signed, reply \"please sign the DPA\" with your company name and signer, and our founder countersigns it. If your form asks something these don't cover, reply with the specific questions and I'll answer them from our documentation.",
      ].join("\n"), [link("/trust"), link("/trust/security-questionnaire.csv")]);
    case "self_serve_sales":
      return r("Buying V19 for your team", `V19 is fully self-serve, so there's no sales call or custom contract to wait for. Plans, prices and what each includes are at ${link("/plans")}, and an owner can start or change a plan at ${link("/control/plans")}. If you have a specific question about fit or limits, reply with it and I'll answer it directly.`, [link("/plans")]);
    case "pricing_info":
      return r("V19 plans and pricing", `Our plans and prices are all published at ${link("/plans")}, including what's free and what each paid plan adds. AI usage is paid from prepaid credit, and you always see the estimated cost before an AI action runs. Tell me what your team needs and I'll point you to the right plan.`, [link("/plans")]);
    case "bug_logged":
      return r("Thanks for reporting this", `Thank you, this really helps. I've logged it with your description for our product team. If you can, reply with the page or screen you were on, what you clicked, and the exact error text; a screenshot is welcome too. Live service status is at ${link("/status")}.`, [link("/status")]);
    case "download_help":
      return r("Installing V19", `The V19 desktop app for Mac and Windows is at ${link("/download")}. On Windows you can also install it from the Microsoft Store. If the installer shows a warning or an error, reply with the exact message and your operating system version, and I'll walk you through it.`, [link("/download")]);
    case "docs_answer":
      return r("Your V19 question", [o.answer, o.sources.length ? `More detail: ${o.sources.slice(0, 3).map((s) => (s.href.startsWith("http") ? s.href : link(s.href))).join(" , ")}` : null].filter(Boolean).join("\n\n"), o.sources.slice(0, 3).map((s) => (s.href.startsWith("http") ? s.href : link(s.href))));
    case "needs_detail":
      return r("A little more detail, please", "I want to get this right for you. Could you reply with: what you were trying to do, the screen or page you were on, and the exact message you saw (a screenshot works)? Please don't include passwords or keys.", []);
    case "dmca_incomplete":
      return r("Your copyright notice", ["Thank you for your notice. To act on it, a copyright notice needs to include:", ...o.missing.map((m) => `• ${m}`), "Please reply with those details. Our designated copyright agent is listed with the U.S. Copyright Office (DMCA-1087791)."].join("\n"), ["DMCA-1087791"]);
    case "data_export_sent":
      return r("A copy of your V19 data", "I've emailed a copy of the personal data V19 holds about your account to the email address on the account. It's a JSON file with your profile, sign-in methods, workspaces you belong to, your support conversations and your recent account activity, plus a checksum so you can tell it wasn't changed. Workspace content such as deployments and audit records belongs to the workspace, and a workspace owner can export it from the workspace settings.", []);
    case "data_export_recent":
      return r("A copy of your V19 data", "A copy of your personal data was already sent to the email address on your account in the last 24 hours, so I haven't sent another. Please check that inbox, including spam. If you still can't find it, reply here tomorrow and I'll send a fresh copy.", []);
    case "data_export_neutral":
      return r("A copy of your V19 data", "If there's a V19 account at this email address, a copy of its personal data is on its way to that address. For privacy, copies only ever go to the email address on the account. If you use V19 with a different address, write to us from that address.", []);
    case "escalated":
      return r(`Your message: ${ESCALATION_LABEL[o.reason].toLowerCase()}`, escalationText(o.reason), []);
    case "thanks":
      return r("You're welcome", "Glad I could help. If anything else comes up, just reply here.", []);
    case "incident_resolved": {
      const what = o.problems.length ? ` (${o.problems.slice(0, 3).join("; ")})` : "";
      return r("Update: the problem you asked about is fixed", `A quick follow-up on your question about V19 being down. The problem I told you about${what} has cleared, and every part of V19 now shows as working on ${link("/status")}. If anything still looks wrong on your side, reply here and tell me what you see.`, [link("/status")]);
    }
    case "rating_thanks":
      return r("Thanks for letting us know", "Thanks for confirming that solved it. If anything else comes up, just reply to this email or write to support@visionxixlabs.com.", []);
  }
}

function r(subject: string, body: string, requiredFacts: string[]): ComposedReply {
  return { subject, body, requiredFacts };
}

function refundEscalationText(reason: RefundEscalationReason): string {
  switch (reason) {
    case "outside_refund_window": return `This purchase is more than ${REFUND_WINDOW_DAYS} days old, which is outside the automatic refund window in our Terms.`;
    case "credit_partly_used": return "Some AI credit has been used since this purchase, so the refund is for the unused part only and needs a person to work out the exact amount.";
    case "above_auto_refund_cap": return "This purchase is larger than I can refund automatically.";
    case "already_refunded": return "This purchase already has a refund recorded against it.";
    case "not_a_refundable_purchase": return "This item isn't refundable cash credit under our Terms (bonus and promotional credit have no cash value).";
    case "payment_record_missing": return "I couldn't match this purchase to its card payment.";
  }
}

function escalationText(reason: EscalationReason): string {
  switch (reason) {
    case "legal": return "Thank you for your message. Legal matters are handled by a person on our team, not by me, so I've passed it to them with your full message. They'll reply to you by email.";
    case "dmca_notice": return "Thank you. Your copyright notice includes the required elements, and I've passed it to our designated copyright agent (DMCA-1087791) for review. They'll reply to you by email.";
    case "privacy_request": return "Thank you. Requests to delete or export personal data are handled by a person on our team so we can confirm the request comes from the account holder. I've passed it on with your message, and they'll reply by email. We handle these as required by the privacy laws that apply to you. If you'd rather do it yourself now: signed in to the cockpit, Settings & sessions → Security → Delete my account schedules deletion of your account (7 days to cancel, with a signed receipt).";
    case "account_security": return "Because this involves the security of your account, a person on our team needs to confirm your identity before anything changes. I've passed your request to them, and they'll reply by email. Please don't send passwords, codes or keys.";
    case "security_report": return "Thank you for reporting this; we take security reports seriously. I've passed your report to the person responsible for security. Please don't test further against other customers' data. They'll reply to you by email.";
    case "abuse_report": return "Thank you for letting us know. I've passed your report, with the details you sent, to the person on our team who handles abuse. They'll reply to you by email if they need anything else.";
    case "refund_outside_policy": return "I've passed your refund request to a person on our team who decides refunds outside the automatic policy. They'll reply to you by email.";
    case "human_requested_twice": return "Of course. I've passed this conversation, with everything you've told me, to a person on our team. They'll reply to you by email.";
    case "unresolved_after_followups": return "I haven't been able to sort this out myself, so I've passed the whole conversation to a person on our team. They'll reply to you by email.";
    case "support_failed": return "Sorry for the wait. I wasn't able to finish answering your message, so I've passed it, with everything you wrote, to a person on our team. They'll reply to you by email.";
    case "customer_unsatisfied": return "I'm sorry my answers haven't solved this. I've passed the whole conversation, including what you told me was still wrong, to a person on our team. They'll reply to you by email.";
  }
}

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * V19 Support tools — the real implementations behind `SupportDeps`.
 * Every write is narrow, logged with logAudit, and safe if the sender's address was forged:
 * links go only to the address stored on the V19 account.
 */
import "server-only";
import { Resend } from "resend";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/security/auditLog";
import { issueEmailVerificationToken, sendEmailVerification } from "@/lib/auth/emailVerification";
import { buildPublicStatus } from "@/lib/status/publicStatusBuilder";
import { answerQuestion, buildIndex, type AnswerIndex } from "@/lib/support/answerKernel";
import { knowledgeEntries } from "@/lib/support/knowledgeBase";
import { listAdminEmails } from "@/lib/auth/platformAdmin";
import type { SupportAccount, SupportDeps, RefundCandidate } from "./agent";
import { ESCALATION_LABEL } from "./policy";
import { plainTextHtml } from "./email";
import { issuePasswordResetToken, issueRefundConfirmToken, supportTokenSecret } from "./tokens";
import { SITE, formatUsd } from "./replies";
import { polishWithV19Ai } from "./polish.server";
import { DATA_EXPORT_ACTION, buildPersonalDataExport, recentlyExported } from "./personalData";
import { readWorkspaceNames } from "@/lib/workspace/workspaceNames";
import { resendSendOptions } from "@/lib/email/resendSend";

const FROM = () => {
  const f = process.env.SUPPORT_FROM_EMAIL || process.env.RESEND_FROM_EMAIL || "support@visionxixlabs.com";
  return f.includes("<") ? f : `V19 Support <${f}>`;
};

export async function sendSupportEmail(input: { to: string; subject: string; text: string; inReplyTo?: string | null; attachments?: { filename: string; content: string }[]; headers?: Record<string, string> }): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key?.startsWith("re_")) return false;
  try {
    const headers: Record<string, string> = { "X-V19-Support": "ai-assistant" };
    Object.assign(headers, input.headers ?? {});
    if (input.inReplyTo) { headers["In-Reply-To"] = input.inReplyTo; headers.References = input.inReplyTo; }
    const result = await new Resend(key).emails.send({ from: FROM(), to: input.to, replyTo: process.env.SUPPORT_REPLY_TO || "support@visionxixlabs.com", subject: input.subject.slice(0, 200), text: input.text, html: plainTextHtml(input.text), headers, ...(input.attachments?.length ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content, "utf8") })) } : {}) }, resendSendOptions());
    return !result.error;
  } catch {
    return false;
  }
}

let docsIndex: AnswerIndex | null = null;

export function liveSupportDeps(): SupportDeps {
  return {
    now: () => new Date(),
    async findAccount(email) {
      const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, email: true, name: true, passwordHash: true, emailVerifiedAt: true } });
      if (!user) return null;
      const memberships = await prisma.orgMembership.findMany({ where: { userId: user.id, acceptedAt: { not: null } }, select: { organizationId: true, role: true }, take: 50 });
      return { userId: user.id, email: user.email, name: user.name, hasPassword: Boolean(user.passwordHash), emailVerified: Boolean(user.emailVerifiedAt), memberships: memberships.map((m) => ({ organizationId: m.organizationId, role: String(m.role) })) };
    },
    async sendPasswordReset(account) {
      const secret = supportTokenSecret();
      const user = await prisma.user.findUnique({ where: { id: account.userId }, select: { id: true, email: true, passwordHash: true } });
      if (!secret || !user?.passwordHash) return false;
      const ok = await sendPasswordResetEmail(user.email, issuePasswordResetToken(secret, { id: user.id, passwordHash: user.passwordHash }));
      await logAudit({ action: "support_password_reset_sent", actor: "system", metadata: { userId: user.id, delivered: ok } });
      return ok;
    },
    async resendVerification(account) {
      const v = issueEmailVerificationToken();
      await prisma.$transaction([
        prisma.emailVerificationToken.deleteMany({ where: { userId: account.userId, usedAt: null } }),
        prisma.emailVerificationToken.create({ data: { userId: account.userId, tokenHash: v.tokenHash, expiresAt: v.expiresAt } }),
      ]);
      const ok = await sendEmailVerification({ to: account.email, token: v.token });
      await logAudit({ action: "support_verification_resent", actor: "system", metadata: { userId: account.userId, delivered: ok } });
      return ok;
    },
    refundCandidate: (account) => findRefundCandidate(account),
    async billingFacts(account) {
      const orgIds = account.memberships.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.organizationId);
      if (!orgIds.length) return [];
      const [plans, names] = await Promise.all([
        prisma.tenantBillingPlan.findMany({ where: { organizationId: { in: orgIds } }, select: { organizationId: true, tier: true, status: true, trialEndsAt: true, currentPeriodEndsAt: true, cancelAtPeriodEnd: true } }),
        readWorkspaceNames(orgIds),
      ]);
      const byOrg = new Map(plans.map((p) => [p.organizationId, p] as const));
      return orgIds.map((id) => {
        const p = byOrg.get(id);
        return { workspaceName: names.get(id) ?? "Your workspace", tier: p?.tier ?? "free", status: p?.status ?? "active", trialEndsAt: p?.trialEndsAt ?? null, currentPeriodEndsAt: p?.currentPeriodEndsAt ?? null, cancelAtPeriodEnd: p?.cancelAtPeriodEnd ?? false };
      });
    },
    async issueRefundConfirmation({ account, organizationId, purchaseId, amountCents, leadId, channel }) {
      const secret = supportTokenSecret();
      if (!secret) return null;
      const token = issueRefundConfirmToken(secret, { leadId, purchaseId, organizationId, userId: account.userId, amountCents });
      if (channel !== "chat") {
        const url = `${SITE}/support/confirm-refund?token=${encodeURIComponent(token)}`;
        const sent = await sendSupportEmail({ to: account.email, subject: "Confirm your V19 refund", text: `Hi,\n\nSomeone asked V19 Support for a refund of ${formatUsd(amountCents)} for unused AI credit on your workspace. If that was you, confirm it here (the link works for 24 hours):\n\n${url}\n\nIf it wasn't you, ignore this email; nothing will change.\n\nWarmly,\nV19 Support\nV19 Support is an AI assistant at Vision XIX Labs.` });
        if (!sent) return null;
      }
      await logAudit({ leadId, action: "support_refund_offered", actor: "system", metadata: { purchaseId, organizationId, amountCents, channel } });
      return { token };
    },
    async statusProblems() {
      try {
        const report = await buildPublicStatus();
        const problems = report.components.filter((c) => !c.informational && (c.verdict === "down" || c.verdict === "degraded")).map((c) => `${c.label} is ${c.verdict === "down" ? "down" : "degraded"}`);
        return { overall: report.overall, problems };
      } catch { return null; }
    },
    docsAnswer(question) {
      docsIndex ??= buildIndex(knowledgeEntries());
      const a = answerQuestion(docsIndex, question);
      return { answered: a.status === "answered", answer: a.answer, sources: a.sources.map((s) => ({ title: s.title, href: s.href })) };
    },
    async sendDataExport(account) {
      const now = new Date();
      const last = await prisma.auditLog.findFirst({ where: { action: DATA_EXPORT_ACTION, metadata: { path: ["userId"], equals: account.userId } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
      if (recentlyExported(last?.createdAt ?? null, now)) return "recently_sent";
      try {
        const user = await prisma.user.findUnique({ where: { id: account.userId }, select: { id: true, email: true, name: true, createdAt: true, emailVerifiedAt: true, mfaEnabledAt: true, passwordHash: true } });
        if (!user) return "failed";
        const [identities, memberships, leads, activity] = await Promise.all([
          prisma.oAuthIdentity.findMany({ where: { userId: user.id }, select: { provider: true, createdAt: true } }),
          prisma.orgMembership.findMany({ where: { userId: user.id }, select: { organizationId: true, role: true, acceptedAt: true }, take: 200 }),
          prisma.lead.findMany({ where: { OR: [{ email: user.email }, { userId: user.id }] }, select: { id: true, source: true, createdAt: true, fullPayload: true }, orderBy: { createdAt: "desc" }, take: 100 }),
          prisma.auditLog.findMany({ where: { metadata: { path: ["userId"], equals: user.id } }, select: { createdAt: true, action: true }, orderBy: { createdAt: "desc" }, take: 500 }),
        ]);
        const doc = buildPersonalDataExport({
          generatedAt: now.toISOString(),
          profile: { userId: user.id, email: user.email, name: user.name, createdAt: user.createdAt.toISOString(), emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null, twoStepEnabled: Boolean(user.mfaEnabledAt), signInWithPassword: Boolean(user.passwordHash) },
          signInProviders: identities.map((i) => ({ provider: i.provider, linkedAt: i.createdAt.toISOString() })),
          workspaces: memberships.map((m) => ({ organizationId: m.organizationId, role: String(m.role), joinedAt: m.acceptedAt?.toISOString() ?? null })),
          supportConversations: leads.map((l) => ({ id: l.id, channel: l.source, createdAt: l.createdAt.toISOString(), subject: leadSubject(l.fullPayload), messages: leadMessages(l.fullPayload) })),
          activity: activity.map((a) => ({ at: a.createdAt.toISOString(), action: a.action })),
        });
        const ok = await sendSupportEmail({
          to: user.email,
          subject: "Your V19 personal data",
          text: `Hi${user.name ? ` ${user.name}` : ""},\n\nAs requested, attached is a copy of the personal data V19 holds about your account (${user.email}). It's a JSON file with a SHA-256 checksum (${doc.integrity.hash}) so you can tell it wasn't changed.\n\nWorkspace content such as deployments and audit records belongs to each workspace; a workspace owner can export it from the workspace settings.\n\nIf you didn't ask for this, you can ignore it: the copy only ever goes to the email address on the account.\n\nV19 Support (an AI assistant)`,
          attachments: [{ filename: `v19-personal-data-${now.toISOString().slice(0, 10)}.json`, content: JSON.stringify(doc, null, 2) }],
        });
        if (!ok) return "failed";
        await logAudit({ action: DATA_EXPORT_ACTION, actor: "system", metadata: { userId: user.id, hash: doc.integrity.hash, counts: doc.counts } });
        return "sent";
      } catch {
        return "failed";
      }
    },
    async recordBug({ leadId, text }) {
      await logAudit({ leadId, action: "support_bug_reported", actor: "system", metadata: { excerpt: text.slice(0, 500) } });
    },
    async notifyFounder({ reason, leadId, customerEmail, channel, subject, text, detail }) {
      await logAudit({ leadId, action: "support_escalated", actor: "system", metadata: { reason, channel, detail: detail ?? null } });
      const to = process.env.SUPPORT_ESCALATION_EMAIL?.trim() ? [process.env.SUPPORT_ESCALATION_EMAIL.trim()] : listAdminEmails();
      if (to.length === 0) return;
      await sendSupportEmail({
        to: to[0],
        subject: `[V19 Support → you] ${ESCALATION_LABEL[reason]}: ${subject || "(no subject)"}`.slice(0, 200),
        text: `V19 Support passed this to you because it is outside what it may decide on its own.\n\nReason: ${ESCALATION_LABEL[reason]}${detail ? `\nDetail: ${detail}` : ""}\nCustomer: ${customerEmail}\nChannel: ${channel}\nReference: ${leadId}\nOpen: ${SITE}/founder/operations#contact-requests\n\n--- Customer message ---\n${text.slice(0, 6_000)}`,
      });
    },
    polish: process.env.V19_SUPPORT_AI_URL ? polishWithV19Ai : undefined,
  };
}

async function findRefundCandidate(account: SupportAccount): Promise<RefundCandidate | null> {
  const orgIds = account.memberships.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.organizationId);
  if (orgIds.length === 0) return null;
  const purchase = await prisma.addOnPurchase.findFirst({
    where: { organizationId: { in: orgIds }, parentPurchaseId: null, status: { in: ["paid", "partially_refunded", "refunded"] }, createdAt: { gte: new Date(Date.now() - 120 * 86_400_000) } },
    orderBy: { createdAt: "desc" },
    select: { id: true, organizationId: true, sku: true, status: true, pricePaidCents: true, refundedAmountCents: true, createdAt: true, stripePaymentIntentId: true, parentPurchaseId: true, appliedAt: true },
  });
  if (!purchase) return null;
  const since = purchase.appliedAt ?? purchase.createdAt;
  const used = await prisma.aIUsageReservation.count({ where: { organizationId: purchase.organizationId, createdAt: { gte: since } } });
  return {
    organizationId: purchase.organizationId,
    facts: {
      purchase: { id: purchase.id, sku: purchase.sku, status: purchase.status, pricePaidCents: purchase.pricePaidCents, refundedAmountCents: purchase.refundedAmountCents, createdAt: purchase.createdAt, stripePaymentIntentId: purchase.stripePaymentIntentId, parentPurchaseId: purchase.parentPurchaseId },
      usedSincePurchase: used > 0,
    },
  };
}

export async function sendPasswordResetEmail(to: string, token: string): Promise<boolean> {
  const url = `${SITE}/auth/reset-password?token=${encodeURIComponent(token)}`;
  return sendSupportEmail({ to, subject: "Reset your V19 password", text: `Hi,\n\nUse this link to choose a new V19 password. It works once and expires in 1 hour:\n\n${url}\n\nIf you didn't ask for this, you can ignore this email; your password stays the same.\n\nV19 Support (an AI assistant at Vision XIX Labs)` });
}

function leadSubject(raw: unknown): string | null {
  const p = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const v = p.subject ?? p.topic;
  return typeof v === "string" ? v.slice(0, 200) : null;
}

function leadMessages(raw: unknown): { at: string; from: string; text: string }[] {
  const s = raw && typeof raw === "object" ? (raw as { support?: { messages?: unknown } }).support : null;
  const msgs = Array.isArray(s?.messages) ? s.messages : [];
  return msgs.flatMap((m) => {
    const r = m && typeof m === "object" ? (m as Record<string, unknown>) : null;
    if (!r || typeof r.text !== "string") return [];
    return [{ at: typeof r.at === "string" ? r.at : "", from: r.role === "v19_support" ? "V19 Support" : "you", text: r.text.slice(0, 4_000) }];
  });
}

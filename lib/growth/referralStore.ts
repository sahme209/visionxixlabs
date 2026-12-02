import { randomBytes } from "node:crypto";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";
import { REFERRAL, isReferralCode, referralCodeFromBytes } from "./referral";

/**
 * Referral codes and acceptances are kept as audit records (no schema change): one
 * `referral.code` row per workspace and one `referral.accepted` row per new account.
 */
type JsonPath = { path: string[]; equals: string };
export interface ReferralDb {
  auditLog: {
    findFirst(args: { where: { action: string; metadata: JsonPath }; select: { metadata: true } }): Promise<{ metadata: unknown } | null>;
    create(args: { data: { action: string; actor: string; metadata: Record<string, unknown> } }): Promise<unknown>;
  };
  user: { findUnique(args: { where: { id: string }; select: { createdAt: true } }): Promise<{ createdAt: Date } | null> };
}

const field = (metadata: unknown, key: string): string | null => {
  const v = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>)[key] : null;
  return typeof v === "string" ? v : null;
};

/** The workspace's referral code, issued on first use. */
export async function referralCodeFor(db: ReferralDb, organizationId: string): Promise<string> {
  const existing = await db.auditLog.findFirst({ where: { action: REFERRAL.codeAuditAction, metadata: { path: ["organizationId"], equals: organizationId } }, select: { metadata: true } });
  const code = field(existing?.metadata, "code");
  if (isReferralCode(code)) return code;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = referralCodeFromBytes(randomBytes(8));
    if (await referrerFor(db, candidate)) continue;
    await db.auditLog.create({ data: { action: REFERRAL.codeAuditAction, actor: "system", metadata: { organizationId, code: candidate } } });
    return candidate;
  }
  throw new Error("referral_code_unavailable");
}

/** The inviting workspace for a code, or null when the code is unknown. */
export async function referrerFor(db: ReferralDb, code: string): Promise<string | null> {
  if (!isReferralCode(code)) return null;
  const row = await db.auditLog.findFirst({ where: { action: REFERRAL.codeAuditAction, metadata: { path: ["code"], equals: code } }, select: { metadata: true } });
  return field(row?.metadata, "organizationId");
}

/**
 * Links a brand-new account to the workspace that invited it, when the visitor accepted an
 * invite (the referral cookie). Once per account; never for a returning user or the inviting
 * workspace itself. Never throws.
 */
export async function recordReferralAcceptance(
  db: ReferralDb,
  input: { userId: string; email: string; cookieValue: string | undefined; now?: Date },
): Promise<"recorded" | "skipped"> {
  try {
    const code = input.cookieValue?.trim().toLowerCase();
    if (!isReferralCode(code)) return "skipped";
    const referrerOrganizationId = await referrerFor(db, code);
    if (!referrerOrganizationId) return "skipped";
    const organizationId = String(deriveWorkspaceIdFromEmail(input.email));
    if (organizationId === referrerOrganizationId) return "skipped";
    const user = await db.user.findUnique({ where: { id: input.userId }, select: { createdAt: true } });
    const now = input.now ?? new Date();
    if (!user || now.getTime() - user.createdAt.getTime() > REFERRAL.newAccountWindowMs) return "skipped";
    const existing = await db.auditLog.findFirst({ where: { action: REFERRAL.acceptedAuditAction, metadata: { path: ["userId"], equals: input.userId } }, select: { metadata: true } });
    if (existing) return "skipped";
    await db.auditLog.create({ data: { action: REFERRAL.acceptedAuditAction, actor: "system", metadata: { userId: input.userId, organizationId, referrerOrganizationId, code } } });
    return "recorded";
  } catch {
    return "skipped";
  }
}

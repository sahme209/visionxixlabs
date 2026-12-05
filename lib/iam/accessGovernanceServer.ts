/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
import "server-only";

/**
 * Production wiring for just-in-time privileged access and access review campaigns: the real database,
 * webhooks, V19's published signing key and the same API-key clean-up as removing someone on Members.
 */
import { prisma } from "@/lib/db";
import { signDeployToken } from "@/lib/credentials/credentialSigner";
import { issuerUrl } from "@/lib/credentials/deployToken";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { revokeApiKeysMadeBy, type RevokeKeysDb } from "@/lib/security/revokeMemberApiKeys";
import { readAccessReview } from "./accessReviewRead";
import { ACCESS_REVIEW_REPORT_FORMAT } from "./accessReviewCampaign";
import { createAccessReviewCampaignService, type Signer } from "./accessReviewCampaignService";
import { createPrivilegedAccessService } from "./privilegedAccessService";

/** Audience of the certification signature. No cloud trust policy accepts it, so it can't be exchanged for access. */
export const ACCESS_REVIEW_SIGNATURE_AUDIENCE = "v19:access-review";

const dispatch = (input: { organizationId: string; eventKind: any; data: Record<string, unknown> }) => dispatchWebhookEvent({ ...input, fireImmediately: true });

const sign: Signer = async ({ organizationId, campaignId, digest, now }) => {
  const claims = {
    iss: issuerUrl(), sub: `org:${organizationId}:access-review:${campaignId}`, aud: ACCESS_REVIEW_SIGNATURE_AUDIENCE,
    iat: Math.floor(now.getTime() / 1000), format: ACCESS_REVIEW_REPORT_FORMAT, digest: { algorithm: "sha256", value: digest },
  };
  const jws = await signDeployToken(claims).catch(() => null);
  if (!jws) return null;
  let keyId = "";
  try { keyId = String(JSON.parse(Buffer.from(jws.split(".")[0], "base64url").toString("utf8")).kid ?? ""); } catch { /* left empty */ }
  return { jws, keyId };
};

async function onRemoved(organizationId: string, userIds: string[], actorUserId: string) {
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { email: true } });
  for (const u of users) {
    const email = u.email?.toLowerCase().trim();
    if (!email) continue;
    try {
      const n = await revokeApiKeysMadeBy(prisma as unknown as RevokeKeysDb, { organizationId, email, reason: "The person who made this key was removed in an access review." });
      if (n > 0) await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "api_keys.revoked_on_removal", subjectKind: "membership", subjectId: email, summary: `Revoked ${n} API key${n === 1 ? "" : "s"} made by a member removed in an access review`, actorUserId, detailJson: { count: n } });
    } catch { /* best-effort; the membership is already removed */ }
  }
}

export const privilegedAccess = createPrivilegedAccessService(prisma, dispatch);
export const accessReviews = createAccessReviewCampaignService(prisma, { snapshot: readAccessReview, sign, dispatch, onRemoved });
export { issuerUrl };

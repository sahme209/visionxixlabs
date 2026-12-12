/**
 * Reads every area for Workspace health (lib/security/workspaceHealth.ts) through the area's own reader
 * and kernel, each on its own: one area that can't be read is null ("Not known right now") and never
 * stops the others. Owners and admins only; the caller checks the role.
 */
import { readCompanySignInHealthFacts } from "@/lib/identity/companySignInHealthFacts";
import { companySignInHealth } from "@/lib/identity/companySignInHealth";
import { readPrivilegedAccessHealthFacts } from "@/lib/iam/privilegedAccessHealthFacts";
import { privilegedAccessHealth } from "@/lib/iam/privilegedAccessHealth";
import { readApproverCoverageFacts } from "@/lib/releaseops/approverCoverageFacts";
import { approverCoverage } from "@/lib/releaseops/approverCoverage";
import { readWebhookHealthFacts } from "@/lib/webhooks/webhookHealthFacts";
import { webhookHealth } from "@/lib/webhooks/webhookHealth";
import { readLeftBehindFacts } from "@/lib/iam/leftBehindFacts";
import { leftBehind } from "@/lib/iam/leftBehind";
import { readUncheckedSecurityAlerts } from "@/lib/cockpit/reviewQueue";
import type { WhsInput, WhsScene } from "./workspaceHealth";

async function safe<T>(read: () => Promise<T | null | undefined>): Promise<T | null> {
  try { return (await read()) ?? null; } catch { return null; }
}

/** The audit trail scene is already read by the Audit & security page; pass it in to avoid reading twice. */
export async function readWorkspaceHealthInput(organizationId: string, auditTrail: WhsScene | null, now = new Date()): Promise<WhsInput> {
  const [sign_in, privileged_access, approvers, webhooks, left_behind, security_alerts] = await Promise.all([
    safe(async () => {
      const f = await readCompanySignInHealthFacts(organizationId);
      if (!f) return null;
      // Nothing set up is not a problem, but it isn't "working as set" either.
      return f.providers.length ? companySignInHealth(f, now) : { tone: "ok" as const, headline: "Not set up; people sign in with their own accounts", needs: [] };
    }),
    safe(async () => { const f = await readPrivilegedAccessHealthFacts(organizationId, now); return f ? privilegedAccessHealth(f, now) : null; }),
    safe(async () => { const f = await readApproverCoverageFacts(organizationId); return f ? approverCoverage(f, now) : null; }),
    safe(async () => { const f = await readWebhookHealthFacts(organizationId, now); return f ? webhookHealth(f, now) : null; }),
    safe(async () => {
      const f = await readLeftBehindFacts(organizationId, now);
      if (!f) return null;
      const s = leftBehind(f);
      // Each person who left with something still in their name is one thing to look at.
      return { tone: s.tone, headline: s.headline, needs: s.people.map((p) => ({ tone: p.items.some((i) => i.tone === "bad") ? "bad" as const : "wait" as const })) };
    }),
    safe(() => readUncheckedSecurityAlerts(organizationId, now)),
  ]);
  return { sign_in, privileged_access, approvers, audit_trail: auditTrail, webhooks, left_behind, security_alerts };
}

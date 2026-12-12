import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { redirect } from "next/navigation";

import { currentContext } from "@/lib/auth/currentContext";
import { canReadAuditEvidence, isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { prisma } from "@/lib/db";
import { OrganizationSessionsPanel } from "./OrganizationSessionsPanel";
import { AuditEvidencePanel } from "@/components/cockpit/AuditEvidencePanel";
import { AuditStreamsPanel } from "@/components/cockpit/AuditStreamsPanel";
import { AuditRetentionPanel } from "@/components/cockpit/AuditRetentionPanel";
import { SealedArchivePanel } from "@/components/cockpit/SealedArchivePanel";
import { AuditorEvidenceSections } from "@/components/cockpit/AuditorEvidenceSections";
import { V19AccessPanel } from "@/components/cockpit/V19AccessPanel";
import { AuditTrailHealth } from "@/components/cockpit/AuditTrailHealth";
import { auditTrailHealth } from "@/lib/audit/auditTrailHealth";
import { readAuditTrailHealthFacts } from "@/lib/audit/auditTrailHealthFacts";
import { WorkspaceHealth } from "@/components/cockpit/WorkspaceHealth";
import { workspaceHealth } from "@/lib/security/workspaceHealth";
import { readWorkspaceHealthInput } from "@/lib/security/workspaceHealthFacts";
import { V19_ACCESS_ACTIONS, V19_ACCESS_WINDOW_DAYS, v19AccessRows } from "@/lib/security/v19Access";

export const dynamic = "force-dynamic";

export default async function AuditSecurityPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/audit-security");
  const canManage = isAdminOrOwner({ email: context.email, roles: context.roles });
  const canRead = canReadAuditEvidence({ email: context.email, roles: context.roles });

  if (!canRead) {
    return (
      <div className="w-full min-w-0">

        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.045em]">Audit access required.</h1>
        <p className="mt-4 max-w-2xl text-sm leading-6 text-zinc-400">The audit log is available to owners, admins, security reviewers and read-only members (the Auditor template). Ask a workspace admin to change your role under Members. Authority is rechecked by the backend on every request.</p>
      </div>
    );
  }

  const organizationId = String(context.organizationId);
  const now = new Date();
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [records, activeSessions, blockedLastDay, failuresLastDay, v19Access, trailFacts] = await Promise.all([
    prisma.secureAuditRecord.findMany({
      where: { organizationId },
      orderBy: { occurredAt: "desc" },
      take: 100,
      select: { id: true, action: true, outcome: true, actorKind: true, actorUserId: true, entityRef: true, correlationId: true, source: true, occurredAt: true, errorCode: true },
    }),
    prisma.desktopSessionRecord.count({ where: { organizationId, revokedAt: null, expiresAt: { gt: now } } }),
    prisma.secureAuditRecord.count({ where: { organizationId, outcome: "blocked", occurredAt: { gte: since } } }),
    prisma.secureAuditRecord.count({ where: { organizationId, outcome: "failure", occurredAt: { gte: since } } }),
    prisma.secureAuditRecord.findMany({
      where: { organizationId, action: { in: [...V19_ACCESS_ACTIONS] }, createdAt: { gte: new Date(now.getTime() - V19_ACCESS_WINDOW_DAYS * 24 * 60 * 60 * 1000) } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { createdAt: true, detail: true, entityRef: true },
    }).then(v19AccessRows).catch(() => null),
    canManage ? readAuditTrailHealthFacts(organizationId, now) : Promise.resolve(null),
  ]);
  const trailScene = trailFacts ? auditTrailHealth(trailFacts, now) : null;
  // Workspace health (owners and admins): every enterprise check as one line, unread areas said, never clear.
  const healthScene = canManage ? workspaceHealth(await readWorkspaceHealthInput(organizationId, trailScene, now)) : null;

  return (
    <div className="w-full min-w-0">

      <h1 className="text-2xl font-medium">Audit &amp; security</h1>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-zinc-400">{canManage ? "Review organization activity and policy decisions, download the evidence your auditor asks for, and manage desktop sessions." : "Review organization activity and policy decisions, and download the audit log and the evidence your auditor asks for. Your role can read this evidence but not change anything; desktop sessions are managed by owners and admins."}</p>

      <section aria-label="Last 24 hours" className="cockpit-brief">
        <div className="cockpit-gates-head">
          <p className="cockpit-gates-headline" data-tone={failuresLastDay ? "red" : blockedLastDay ? "amber" : "green"}>{!blockedLastDay && !failuresLastDay ? "Nothing was blocked or failed in the last 24 hours" : [blockedLastDay ? `${blockedLastDay} blocked` : "", failuresLastDay ? `${failuresLastDay} failed` : ""].filter(Boolean).join(" and ") + " in the last 24 hours"}</p>
          <p className="cockpit-gates-detail">{blockedLastDay || failuresLastDay ? "Blocked means a rule refused the action. Failed means it was allowed and did not finish." : "Every action is recorded as it happens; refusals and failures show here first."}</p>
        </div>
        <dl className="cockpit-brief-facts">
          <div data-tone={blockedLastDay ? "amber" : undefined}><dt>Blocked</dt><dd>{blockedLastDay}</dd><a href="#audit-events-heading" aria-label="Go to recent audit evidence">→</a></div>
          <div data-tone={failuresLastDay ? "red" : undefined}><dt>Failed</dt><dd>{failuresLastDay}</dd><a href="#audit-events-heading" aria-label="Go to recent audit evidence for failures">→</a></div>
          <div><dt>Desktop sessions signed in</dt><dd>{activeSessions}</dd>{canManage && <a href="#organization-sessions-heading" aria-label="Go to active desktop sessions">→</a>}</div>
        </dl>
      </section>

      {healthScene && <WorkspaceHealth scene={healthScene} />}

      {trailScene && <AuditTrailHealth scene={trailScene} />}

      <SectionTabs label="Audit and security sections" keepMounted items={[
        { id: "activity", label: "Activity", content: <>
      <V19AccessPanel rows={v19Access} />
      <AuditEvidencePanel records={records.map(record => ({ ...record, occurredAt: record.occurredAt.toISOString() }))} />
      <form action="/api/control/audit-security/export" method="get" aria-labelledby="audit-export-heading" className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4">
        <h2 id="audit-export-heading" className="text-sm font-medium">Export audit log</h2>
        <p className="mt-1 text-xs leading-5 text-zinc-400">Download this workspace&apos;s audit records for a security tool or an auditor: time, action, outcome, actor, subject and correlation ID, newest first, up to 10,000 records. The export itself is recorded.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Period
            <select name="days" defaultValue="30" className="mt-1 block">
              <option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
            </select></label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" defaultValue="csv" className="mt-1 block">
              <option value="csv">CSV (spreadsheets)</option><option value="ndjson">NDJSON (log tools)</option>
            </select></label>
          <button type="submit" className="cockpit-btn">Download audit log</button>
        </div>
      </form>

        </> },
        { id: "evidence", label: "Evidence for auditors", content: <AuditorEvidenceSections canReviewAccess={canManage} /> },
        { id: "retention", label: "Streams & retention", content: <>
      {(context.roles.includes("owner") || context.roles.includes("admin")) && <div id="audit-trail-streams" className="scroll-mt-24"><AuditStreamsPanel /></div>}

      <div id="audit-trail-retention" className="scroll-mt-24"><AuditRetentionPanel isOwner={context.roles.includes("owner")} canPlaceHold={context.roles.includes("owner") || context.roles.includes("admin")} /></div>

      <SealedArchivePanel />

        </> },
        ...(canManage ? [{ id: "sessions", label: "Desktop sessions", content: <OrganizationSessionsPanel /> }] : []),
        { id: "documents", label: "Data & documents", content: <>
      {context.roles.includes("owner") && (
        <section aria-labelledby="workspace-export-heading" className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4">
          <h2 id="workspace-export-heading" className="text-sm font-medium">Download all workspace data</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Every record this workspace holds, with no row limit: members, environments, approval rules, deployment targets, repositories, checks and results, deployments, approvals, agent requests, imports, purchases, invoices, webhooks, API keys and the full audit log. One ZIP with a file per table, a README and a SHA-256 for every file. Secrets are never included. Only owners can download it, and each download is recorded in the audit log.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a href="/api/control/workspace-export/full" download className="cockpit-btn cockpit-btn-primary">Download everything (ZIP)</a>
            <a href="/api/control/workspace-export" className="cockpit-btn">Quick JSON summary</a>
            <a href="/trust/leaving" className="text-xs text-zinc-400 underline underline-offset-2 hover:text-zinc-200">If you leave V19</a>
          </div>
          <p className="mt-2 max-w-2xl text-[12px] leading-4 text-zinc-500">The JSON summary stops at 5,000 rows per table and says so in the file. Use the ZIP for a complete copy.</p>
        </section>
      )}

      <section aria-labelledby="vendor-review-heading" className="mt-6 rounded-xl border border-white/8 bg-[#111111] p-4">
        <h2 id="vendor-review-heading" className="text-sm font-medium">Vendor review documents</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">For your security or procurement team: the security questionnaire, subprocessors, V19&apos;s security policies, the DPA template and our self-assessments. None of them is an independent audit.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href="/trust" className="cockpit-btn">Open the Trust Center</a>
          <a href="/trust/dpa" className="cockpit-btn">DPA template</a>
          <a href="/trust/policies/all" download className="cockpit-btn">Download security policies</a>
        </div>
      </section>

        </> },
      ]} />
    </div>
  );
}

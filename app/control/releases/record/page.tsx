import { randomUUID } from "node:crypto";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { CustodyThread } from "@/components/cockpit/CustodyThread";
import { custodyRecordOf } from "@/lib/releaseops/custodyThread";
import { evidencePackHref } from "@/lib/onboarding/firstReceipt";
import { assembleReleaseEvidence, EVIDENCE_REPO, EVIDENCE_SHA } from "@/lib/releaseops/releaseEvidenceService";
import { SERVICE_SETUP_HREF, type ReleaseServices, type ServiceState } from "@/lib/releaseops/releaseServices";
import Link from "next/link";

export const dynamic = "force-dynamic";
export const metadata = { title: "Release record" };

function Notice({ title, message }: { title: string; message: string }) {
  return <section className="max-w-2xl rounded-xl border border-white/10 p-4">
    <h1 className="text-2xl font-semibold">{title}</h1>
    <p className="mt-2 text-sm text-zinc-300">{message}</p>
    <p className="mt-4"><a href="/control/audit-security#evidence-release" className="cockpit-btn">Choose a repository and commit</a></p>
  </section>;
}

/**
 * /control/releases/record?repository=owner/name&commit=<40-hex>
 * One release's proof as a picture (the Custody thread), drawn from the same evidence pack the workspace
 * can download: who asked, who approved, each gate, where it ran and the audit seal over it. Read-only;
 * any workspace member can open it and opening it is audited (best-effort), like an export.
 */
export default async function ReleaseRecordPage({ searchParams }: { searchParams: Promise<{ repository?: string; commit?: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return <Notice title="Release record" message="This page needs an active workspace membership." />;
  const params = await searchParams;
  const repository = params.repository?.trim() ?? "";
  const commit = params.commit?.trim() ?? "";
  if (!EVIDENCE_REPO.test(repository) || !EVIDENCE_SHA.test(commit)) return <Notice title="Release record" message="A release record is kept per commit. Enter the repository as owner/name and the full 40-character commit." />;
  const organizationId = String(c.organizationId);
  const evidence = await assembleReleaseEvidence(organizationId, repository, commit).catch(() => null);
  if (!evidence) return <Notice title="Release record" message="The record could not be read just now. Reload the page to try again." />;
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: `release_evidence:${repository}@${evidence.pack.subject.commitSha}`, correlationId: randomUUID() as CorrelationId, detail: { digest: evidence.digest, deployments: evidence.pack.summary.deployments, signed: Boolean(evidence.signature), format: "record" } });
  } catch { /* best-effort */ }
  const { pack } = evidence;
  const zip = evidencePackHref({ repository, commit });
  const nothing = pack.deployments.length === 0 && pack.approvals.length === 0;
  return <section className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs uppercase tracking-[0.08em] text-zinc-500">Release record</p>
        <h1 className="mt-1 text-2xl font-semibold">{repository}</h1>
        <p className="mt-1 break-all font-mono text-xs text-zinc-400">{pack.subject.commitSha}</p>
      </div>
      {zip && <a href={zip} className="cockpit-btn cockpit-btn-primary">Download evidence pack</a>}
    </div>
    {nothing
      ? <p className="max-w-2xl text-sm text-zinc-300">V19 has no deployment or approval recorded for this commit in this workspace. Check the repository and commit, or the workspace selector.</p>
      : <CustodyThread record={custodyRecordOf(pack)} />}
    {pack.v19Services && <ReleaseAcrossV19 services={pack.v19Services} />}
    {pack.gaps.length > 0 && <section aria-labelledby="record-gaps" className="max-w-3xl">
      <h2 id="record-gaps" className="text-base font-medium">What this record does not show</h2>
      <ul className="mt-2 space-y-1.5 text-sm text-zinc-400">{pack.gaps.map((gap) => <li key={gap} className="flex gap-2"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-500" />{gap}</li>)}</ul>
    </section>}
  </section>;
}

const STATE_DOT: Record<ServiceState, string> = { recorded: "bg-emerald-400", none: "bg-zinc-400", not_set_up: "bg-zinc-600", unknown: "bg-zinc-500" };

/** The same release across V19's own services: one line each, and where to set up the ones this workspace doesn't use. */
function ReleaseAcrossV19({ services }: { services: ReleaseServices }) {
  return <section aria-labelledby="record-across" className="max-w-3xl">
    <h2 id="record-across" className="text-base font-medium">Across V19</h2>
    <p className="mt-1 text-sm text-zinc-400">What V19&apos;s other services recorded about this release, so you don&apos;t have to open each one.</p>
    <ul className="mt-3 divide-y divide-white/5 rounded-lg border border-white/10">
      {services.lines.map((l) => <li key={l.service} className="flex gap-3 px-4 py-3 text-sm">
        <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATE_DOT[l.state]}`} />
        <div className="min-w-0">
          <p className="font-medium text-zinc-200">{l.name}</p>
          <p className="mt-0.5 text-zinc-400">{l.line}</p>
          {l.state === "not_set_up" && <Link href={SERVICE_SETUP_HREF[l.service]} className="mt-1 inline-block text-xs text-zinc-300 underline underline-offset-2 hover:text-white">Set up {l.name}</Link>}
        </div>
      </li>)}
    </ul>
  </section>;
}

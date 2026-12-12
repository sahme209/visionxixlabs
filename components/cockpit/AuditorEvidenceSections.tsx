import Link from "next/link";
import { AuditorRoomPanel } from "@/components/cockpit/AuditorRoomPanel";
import { EvidenceSchedulesPanel } from "@/components/cockpit/EvidenceSchedulesPanel";
import { paidAddOnsLive } from "@/lib/billing/paidAddOns";

/**
 * Everything an auditor asks for, in the order they ask: one release, a period's change report,
 * the same period mapped to a framework, then ways to hand it over (scheduled delivery, the
 * optional paid auditor room right under the free pack) and the periodic user access review.
 * Lives on Audit & security (the desktop app keeps it under Settings → Audit as well), so a
 * compliance owner finds the evidence next to the audit log instead of among delivery charts.
 */
export function AuditorEvidenceSections({ canReviewAccess }: { canReviewAccess: boolean }) {
  return (
    <>
      <p className="mt-6 max-w-2xl text-sm leading-6 text-zinc-400">Download the evidence an auditor asks for. Each file lists missing evidence as a gap instead of filling it in. Coverage is measured, never certified; your auditor decides.</p>
      <section aria-labelledby="evidence-release" className="mt-8">
        <h2 id="evidence-release" className="text-base font-medium">Export release evidence</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Download the evidence pack for one commit: who requested and approved each deployment, the check results CI reported (including SBOM, provenance, signing and scan checks), artifact digests, change tickets, the audit events, one combined timeline and the audit seal that covers them.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>The pack carries a SHA-256 digest and V19&apos;s signature, which an auditor can check against V19&apos;s public keys with the verifier included in the zip. Configuration values are not included, only their fingerprints. Missing evidence is listed as a gap, never filled in.</p></details>
        <form method="get" action="/api/control/releases/evidence-pack" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Repository
            <input name="repository" required pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+" placeholder="owner/name" spellCheck={false} className="mt-1 block w-48 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200 focus-visible:outline-2 focus-visible:outline-zinc-300" />
          </label>
          <label className="max-w-full text-xs text-zinc-400">Full commit SHA
            <input name="commit" required pattern="[0-9a-fA-F]{40}" placeholder="40 hexadecimal characters" spellCheck={false} className="mt-1 block w-80 max-w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-200 focus-visible:outline-2 focus-visible:outline-zinc-300" />
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" defaultValue="zip" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="zip">Zip for auditors</option><option value="json">JSON only</option></select>
          </label>
          <button type="submit" className="cockpit-btn cockpit-btn-primary">Download evidence pack</button>
          <button type="submit" formAction="/control/releases/record" className="cockpit-btn">See the record</button>
        </form>
      </section>

      <section aria-labelledby="evidence-change-report" className="mt-8">
        <h2 id="evidence-change-report" className="text-base font-medium">Change-management report</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Every recorded deployment in a period with who triggered it, the branch policy, review evidence, blocking checks, any emergency bypass and the outcome, plus a SHA-256 digest. Missing evidence is flagged as an exception, so an auditor sees the gaps as well as the controls. Up to 366 days.</p>
        <form method="get" action="/api/control/compliance/change-report" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">From
            <input type="date" name="from" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">To
            <input type="date" name="to" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="csv">CSV</option><option value="json">JSON</option></select>
          </label>
          <button type="submit" className="cockpit-btn">Download report</button>
        </form>
      </section>

      <section aria-labelledby="evidence-change-tickets" className="mt-8">
        <h2 id="evidence-change-tickets" className="text-base font-medium">V19 change tickets</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Every V19 change ticket raised in a period: risk and why, who asked, who approved and when, the window, how it closed (the deploy and any incidents) and emergency reviews. Owners and admins; up to 400 days. Tickets kept in Jira or ServiceNow stay in those tools.</p>
        <form method="get" action="/api/control/change-tickets" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <input type="hidden" name="export" value="csv" />
          <label className="text-xs text-zinc-400">From
            <input type="date" name="from" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">To
            <input type="date" name="to" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <button type="submit" className="cockpit-btn">Download tickets (CSV)</button>
        </form>
      </section>
      <section aria-labelledby="evidence-regulator-pack" className="mt-8">
        <h2 id="evidence-regulator-pack" className="text-base font-medium">Regulator evidence pack</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">The same period mapped to one framework&apos;s change-management controls: recorded, authorized, tested, independently reviewed, emergency changes agreed, a way back, and changes made outside V19.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Each control shows its coverage and the exact deployments or changes that are exceptions. Includes config, flag, database and access changes and AI agent requests, not only code. Coverage is measured, not certified; your auditor decides.</p></details>
        <form method="get" action="/api/control/compliance/regulator-pack" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Framework
            <select name="framework" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="dora">DORA (EU)</option><option value="sox">SOX ITGC</option><option value="soc2">SOC 2 CC8.1</option><option value="pci">PCI DSS 6.5</option><option value="iso27001">ISO 27001 A.8.32</option><option value="hipaa">HIPAA Security Rule</option><option value="hitrust">HITRUST CSF</option><option value="nist80053">NIST SP 800-53 CM-3</option></select>
          </label>
          <label className="text-xs text-zinc-400">From
            <input type="date" name="from" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">To
            <input type="date" name="to" required className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="json">JSON (full)</option><option value="csv">CSV (controls)</option></select>
          </label>
          <button type="submit" className="cockpit-btn">Download pack</button>
        </form>
      </section>

      <AuditorRoomPanel live={paidAddOnsLive()} />

      <EvidenceSchedulesPanel />

      {canReviewAccess && <section aria-labelledby="evidence-access-review" className="mt-8">
        <h2 id="evidence-access-review" className="text-base font-medium">User access review</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Every member of this workspace with their role, when access was granted and their latest recorded activity, with a keep, revoke or investigate suggestion for the periodic access review auditors ask for.</p>
      <details className="cockpit-how"><summary>How it works</summary><p>Activity means an action recorded in the audit log or a desktop app check-in; browsing in the web app is not recorded. Suggestions are for a person to decide; nothing is changed. Owners and admins only. For signed review campaigns, use <Link href="/control/access" className="underline underline-offset-4">Privileged access → Access reviews</Link>.</p></details>
        <form method="get" action="/api/control/access-review" className="mt-4 flex max-w-2xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Suggest revoking after
            <select name="days" defaultValue="90" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="365">365 days</option></select>
          </label>
          <label className="text-xs text-zinc-400">Format
            <select name="format" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200"><option value="csv">CSV</option><option value="json">JSON</option></select>
          </label>
          <button type="submit" className="cockpit-btn">Download review</button>
        </form>
      </section>}

    </>
  );
}

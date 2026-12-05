import type { Metadata } from "next";
import { Callout, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";
export const metadata: Metadata = {
 title: "Break-glass runbook — V19 Documentation",
 description: "What protected releases do when V19 can't be reached, how to ship an urgent fix safely, and how the record is kept.",
 alternates: { canonical: "/docs/break-glass" },
};
export default function BreakGlassDocsPage() {
 return <>
  <DocHeader kicker="Reference · Outages" title="Ship safely when V19 is down."
   summary="What protected releases do when V19 can't answer, the owner-set fallback rule, the one-page break-glass steps, and how every release made that way stays on the record." />
  <DocSection id="default" kicker="01" title="By default, nothing ships without V19">
   <p>V19 fails closed. A job that asks V19 through the gate script (<code>scripts/v19-gate/gate.sh</code>) stops when it can&apos;t reach V19, and changes nothing. A GitHub environment that has the V19 App as a deployment protection rule waits for V19&apos;s answer for up to 30 days, as GitHub allows. When V19 is back, the waiting run appears on the run map and in the Agent gateway inbox, and a person decides it as usual.</p>
   <p>That is the safe default, and you don&apos;t have to change it. The rest of this page is for teams that must still be able to ship an urgent fix while their approval system is down.</p>
  </DocSection>
  <DocSection id="fallback" kicker="02" title="Optional: the owner-set fallback rule">
   <p>A workspace owner can turn on a fallback in the cockpit under <em>Agent gateway → If V19 can&apos;t be reached</em>: choose the repositories, the environments (for example production only) and how long V19 must be unreachable before a release may go ahead (5 to 240 minutes, 30 by default). The rule lasts up to 90 days and is in the audit log with who issued it.</p>
   <p>V19 signs the rule with the same Ed25519 key it uses for signed change records, published at <code>/api/trust/change-record-key</code>. Store the rule as the CI secret <code>V19_OUTAGE_FALLBACK</code> and V19&apos;s public key as <code>V19_TRUSTED_KEY</code>, and pass both to the gate step beside <code>V19_API_KEY</code>. The gate checks the signature itself with OpenSSL, so it works while V19 is down; an edited, expired or foreign rule, or one for another repository or environment, turns the fallback off and the job fails closed as before.</p>
   <Callout variant="info" title="What counts as V19 being down">Only no answer at all, or a server error, for the whole wait. If V19 answers anything, even &ldquo;still waiting for a person&rdquo;, a rejection, an expiry or a refused key, it is up and the fallback never applies. Any answer restarts the wait.</Callout>
   <p>When the gate uses the rule, the job goes ahead and the gate writes <em>Emergency change: V19 was unreachable</em> in the job summary, with the rule, the commit and the times. At the job&apos;s <code>outcome</code> step it reports the emergency change to V19, retrying while V19 is still down. If V19 still can&apos;t take it, the record stays in the job log; run <code>gate.sh report-emergency</code> later with the same runner folder, or give the record to an owner.</p>
   <p>To turn the fallback off, revoke the rule in the cockpit and delete the secret. A revoked rule still in CI would work during an outage, so V19 flags any use made after revocation.</p>
  </DocSection>
  <DocSection id="runbook" kicker="03" title="Break-glass steps">
   <ol className="list-decimal space-y-2 pl-5">
    <li><strong>Confirm V19 is down, not slow to decide.</strong> Check <a href="/status">the status page</a> and the gate&apos;s log: an outage shows &ldquo;V19 can&apos;t be reached (HTTP 000 or 5xx)&rdquo;. A request that is still pending means V19 is up and waiting for a person: ask an approver instead.</li>
    <li><strong>With a fallback rule:</strong> let the job wait. It goes ahead by itself after the rule&apos;s wait and is recorded as an emergency change. Don&apos;t bypass anything by hand.</li>
    <li><strong>Without a rule, using the V19 App on a GitHub environment:</strong> a repository administrator can use GitHub&apos;s own bypass (if &ldquo;Allow administrators to bypass configured protection rules&rdquo; is on for the environment) or a required reviewer on the environment. GitHub records who did it. Write down the run, the commit and why.</li>
    <li><strong>Never remove the V19 rule to ship.</strong> Removing or loosening a protection is itself a change V19 flags (next section). If you had to, put it back as soon as the fix is out.</li>
    <li><strong>Afterwards, within one working day:</strong> an owner or admin who didn&apos;t start the release reviews each emergency change in the cockpit under <em>Agent gateway</em> with what they checked. Until then it is an exception in the regulator pack.</li>
   </ol>
  </DocSection>
  <DocSection id="detection" kicker="04" title="Removing V19's protection is flagged">
   <p>Every morning V19 checks each GitHub environment that has asked it for a decision in the last 90 days. If the V19 App is no longer one of its deployment protection rules, or the environment was deleted, V19 records it once per removal in the audit log (<code>governance.protection_rule_missing</code>) and sends the <code>change.bypass_detected</code> webhook.</p>
   <p>You can also send GitHub&apos;s audit log to V19 (audit log streaming or the REST API, through a small forwarder) at <code>POST /api/v1/changes/observed</code> with <code>provider: &quot;github_audit&quot;</code>. V19 keeps only actions that remove or override a protection it relies on: a removed or changed deployment protection rule, a deleted environment, branch protection turned off, an administrator overriding branch protection, a change to who may bypass it, and a deleted or changed ruleset. Tag the V19 environment with <code>cloud:gh-</code> and your GitHub organization, for example <code>cloud:gh-acme</code>; these changes are never explained by a deployment, so each one is an unexplained change in the regulator pack until someone acknowledges it. GitHub provides the organization audit log API on GitHub Enterprise Cloud.</p>
  </DocSection>
  <DocSection id="record" kicker="05" title="What the regulator pack shows">
   <p>Each release made under the fallback rule appears in the pack&apos;s AI-agent and gateway records, and counts under <em>emergency changes</em>. It counts as authorized and reviewed only after an owner or admin reviewed it; until then it is listed as an exception under emergency, authorized and reviewed. Rule misuse (a revoked rule, or a shorter wait than the rule allows) is written on the record and in the audit log. A report that doesn&apos;t carry a rule V19 issued to your workspace is refused and logged.</p>
   <Callout variant="info" title="What this is not">The fallback is a control you choose for your own CI; it doesn&apos;t change how GitHub waits on the V19 App, which has no &ldquo;go ahead after N minutes&rdquo; option. V19 does not promise an uptime level. The pack reports recorded facts; your auditor decides whether your emergency procedure is effective.</Callout>
  </DocSection>
  <DocFooterNav />
 </>;
}

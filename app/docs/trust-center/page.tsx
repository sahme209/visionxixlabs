import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection, DocVideo } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Trust Center for security reviewers — V19 Documentation",
 description: "Review V19 as a vendor: what changed since your last review, the questionnaire assistant, the one-file review pack and the machine-readable trust profile.",
 alternates: { canonical: "/docs/trust-center" },
};

const M = "/docs/whats-new/2026-12-05";

export default function TrustCenterDocsPage() {
 return <>
  <DocHeader kicker="Trust & security" title="Review V19 as a vendor."
   summary="The Trust Center publishes V19's controls, questionnaire answers, policies, subprocessors and security updates. These tools help a security or procurement reviewer get through a first review or a yearly re-review without waiting on anyone." />
  <Callout variant="warning" title="Self-assessed, not audited">V19 has no SOC 2 report or ISO 27001 certificate, and no third-party penetration test yet. Every answer and control on the Trust Center is V19&apos;s own self-assessment, and the tools below only re-show what is already published there. They never write a new answer.</Callout>

  <DocSection id="changes" kicker="01" title="See what changed since your last review">
   <p>Open <Link href="/trust/changes">Trust Center → What changed</Link> and enter the date of your last review. V19 lists every security update, subprocessor change and document revision published since then, including on that day, newest first, each with a link to check it. The counts at the top say how many of each kind there are, and when no subprocessor changed the page says so plainly.</p>
   <p>Leave the date empty to see every change. To share a view with a colleague, add the date to the address, for example <code>/trust/changes?since=2026-06-30</code>. To see only one type of change, pick <strong>Security updates</strong>, <strong>Subprocessor changes</strong> or <strong>Documents</strong> under the counts; the choice is added to the address too, such as <code>&amp;type=subprocessor</code>. <strong>Download changes (CSV)</strong> saves the list you are looking at for your review file. The date and type stay in your browser tab and are not sent to V19.</p>
   <p>Each new subprocessor in the change log on <Link href="/trust#subprocessor-changes">/trust</Link> and in the <Link href="/trust/subprocessors.xml">subprocessor feed</Link> shows the day it starts handling customer data and the last day to object, which is the day before. The DPA promises at least 14 days' notice, and a test fails the build if a new entry gives less, unless it is marked as an urgent security or availability change. A paid service that runs on a newly announced subprocessor takes no new purchase before that start date: the V19-run servers and the sealed 7-year archive run on Amazon Web Services, announced on December 7, 2026, so new customers can start them from December 21, and the cockpit says so where they would be bought. A workspace that already has one can renew before then, because its data is already there. The subprocessor table on /trust, the subprocessors.csv in the review pack and the subprocessors list in profile.json carry the same start date for each newly announced subprocessor; the others read as already in use.</p>
   <DocVideo src={`${M}/trust-changes.mp4`} poster={`${M}/trust-changes-poster.webp`} label="Entering a last review date on the Trust Center changes page" caption="Entering 12/03/2026 narrows the list to the 26 changes published since then. Recorded on a local build with V19's real published data." />
  </DocSection>

  <DocSection id="questionnaire" kicker="02" title="Answer your questionnaire from what V19 publishes">
   <p>Paste the questions from your own security questionnaire into <Link href="/trust/questionnaire-assistant">the questionnaire assistant</Link>, one per line or as rows copied from a spreadsheet, up to 150 at a time. For each question it finds the closest published answer, control, document or policy and labels it:</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-400">
    <li><strong>Likely answer</strong>: a published answer to the same question.</li>
    <li><strong>Related, check it</strong>: published text on the topic that may not answer the exact question.</li>
    <li><strong>No published answer</strong>: nothing matches. Ask V19 through the Security topic on the <Link href="/contact">contact page</Link>.</li>
   </ul>
   <p><strong>Download answers (CSV)</strong> gives one row per question with the answer and its source link, ready to paste back into your sheet. The questions are matched in your browser and are never sent to V19. Use <strong>Try an example</strong> to see it work first.</p>
   <DocVideo src={`${M}/trust-questionnaire.mp4`} poster={`${M}/trust-questionnaire-poster.webp`} label="The questionnaire assistant answering five example questions" caption="Try an example fills five common questions and matches each to published text, with its label and source." />
  </DocSection>

  <DocSection id="review-pack" kicker="03" title="Download the whole review in one file">
   <p><Link href="/trust/review-pack.zip">review-pack.zip</Link> holds every downloadable document: the control library, the security questionnaire, the SOC 2 self-assessment, the change-control crosswalk, the accessibility report, the subprocessor list, the DPA template and all seven security policies. Its <code>README</code> says what each file is, which documents are sent on request, and which don&apos;t exist yet.</p>
   <p>Check that nothing was altered in transit with the included manifest:</p>
   <pre tabIndex={0} className="overflow-x-auto rounded-lg border border-white/10 bg-black/30 px-4 py-3 text-xs"><code>{`unzip review-pack.zip -d v19-review && cd v19-review
shasum -a 256 -c MANIFEST.sha256`}</code></pre>
  </DocSection>

  <DocSection id="profile" kicker="04" title="Import the trust profile into your vendor-risk tool">
   <p><Link href="/trust/profile.json">/trust/profile.json</Link> is the whole Trust Center as one machine-readable file, so vendor-risk and procurement tools can import it instead of copying from the page. It covers company details, assurance status, every control with its status, evidence and SOC 2 and ISO 27001 mapping, every questionnaire answer, each change-safety framework with its page, auditor brief and browser-only readiness self-check (<code>changeSafety</code>), subprocessors with the 14-day change notice and each change's start date and objection deadline (<code>subprocessorChangeNotice</code>), policies, documents and security updates. Each item links back to where a person can check it.</p>
   <p>It is built from the same data as the page, so it can&apos;t say more than the page does: <code>certifications</code> is an empty list, <code>thirdPartyPenetrationTest</code> is <code>false</code>, self-assessments carry <code>audited: false</code>, and the gaps and &quot;No&quot; answers are included.</p>
   <p>An <code>availability</code> section says plainly that V19 offers no uptime SLA and that status figures are measured, not promised, and links to the <Link href="/status">status page</Link>, the 90-day <Link href="/status/history.csv">history CSV</Link>, the 12-month <Link href="/status/incidents.csv">incident list</Link>, <Link href="/api/status">/api/status</Link>, the incident feed, the badge, the <Link href="/status/uptime.svg">uptime badge</Link> and all eight Statuspage v2 endpoints. Its <code>uptimeCounting</code> field states the counting rule: figures start at the first hourly check, every unchecked or degraded hour after that counts against them, and a window shows the date checks began (for example &quot;since Nov 30&quot;) until it is fully covered. The SLA questionnaire answer and the one-page summary point to the same history CSV.</p>
   <p>An <code>incidentResponse</code> section gives the notice commitment (within 72 hours of confirming a security incident affecting your data), links the response plan and says whether it has been tested in a tabletop exercise (not yet), and links the 12-month <Link href="/status/incidents.csv">incident list</Link> (with an <code>incidentListSince</code> template for only the incidents since a review date) and the incident feed, and points to the median time to the first public update over the last 90 days on <Link href="/status#status-past">the status page</Link>.</p>
   <p>For a printable overview, open the <Link href="/trust/summary">one-page trust summary</Link> and print it to PDF. It includes an incident response section: the 72-hour customer notice, whether the response plan has been tested in a tabletop exercise yet (it has not), and the incident list.</p>
  </DocSection>

  <DocSection id="tamper-test" kicker="05" title="Try to tamper with the audit trail">
   <p>The <Link href="/security#tamper-test">Security page</Link> lets you test the audit seal chain yourself. Pick a change, such as swapping who approved a deploy, deleting an event or rewriting a seal to hide an edit, and watch which hourly seal stops verifying. It uses sample data and SHA-256 in your browser, the same chain design as V19&apos;s real seals.</p>
   <DocVideo src={`${M}/security-tamper.mp4`} poster={`${M}/security-tamper-poster.webp`} label="The audit tamper test on the Security page" caption="Each change breaks a different seal. Rewriting the seal too still breaks the chain at the next seal, because every seal links to the one before it." />
   <DocFigure src={`${M}/security-tamper.webp`} width={1600} height={895} alt="Seal 2 shows Broken after the approver was changed" caption="Seals make edits detectable; they do not stop someone with database access from making them. Keeping a copy of the latest seal outside V19 is what exposes a rewritten chain." />
  </DocSection>
  <DocFooterNav />
 </>;
}

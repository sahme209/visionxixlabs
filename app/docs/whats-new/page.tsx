import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection, DocVideo } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "What's new, explained — V19 Documentation",
 description: "Each V19 change with what it does, who can use it, where to find it, and screenshots or short clips. Newest first.",
 alternates: { canonical: "/docs/whats-new" },
};

const M = "/docs/whats-new/2026-12-05";

function Item({ title, where, children }: { title: string; where: string; children: React.ReactNode }) {
 return (
  <div className="border-t border-white/8 pt-5">
   <h3 className="text-base font-medium text-zinc-100">{title}</h3>
   <p className="mt-1 text-xs text-zinc-500">{where}</p>
   <div className="mt-3 space-y-3 text-sm leading-relaxed text-zinc-300">{children}</div>
  </div>
 );
}

export default function WhatsNewDocsPage() {
 return <>
  <DocHeader kicker="Start here" title="What's new, explained."
   summary="Every change V19 ships, with what it does, who can use it and where to find it, and a screenshot or short clip when seeing it helps. The short release list lives in the changelog; this page explains each item and links to its full guide." />
  <Callout variant="info" title="About the pictures">Screens show V19&apos;s own sample company, Northwind Bank, and its sample people (Alex Rivera, Priya Shah, Sam Okafor, Jordan Lee). Clips have no sound and start when you press play. Trust Center and status pages show V19&apos;s real published data.</Callout>

  <DocSection id="2026-12-05" kicker="December 5, 2026" title="Daily work in the desktop app">
   <Item title="Review production changes in Tickets" where="Desktop → Tickets → Production changes · everyone can read; owners and admins record reviews">
    <p>Changes seen in your cloud audit logs that no V19 deploy explains now appear next to your tickets, with the 30-day counts: unexplained, seen in audit logs, refused at a gate and halted by a health check. Write what you found, for example the approved hotfix, and choose <strong>Mark reviewed</strong>. The review is recorded in the audit log; the change still counts as unexplained, because a review is not a deploy. <strong>Watched accounts</strong> warns when an account has sent nothing recently, since a silent watch looks just like a safe account.</p>
    <DocVideo src={`${M}/desktop-production-changes.mp4`} poster={`${M}/desktop-production-changes-poster.webp`} label="Recording a review of an unexplained production database change in the desktop app" caption="Recording a review for a database change made outside V19, then checking the watched accounts." />
    <p>Set-up and the rules for what counts as explained: <Link href="/docs/audit-logs#changes-outside-v19">Find production changes made outside V19</Link>.</p>
   </Item>
   <Item title="⌘K finds runs and remembers where you were" where="Desktop and cockpit · ⌘K on Mac, Ctrl+K on Windows and Linux">
    <p>Type any words in any order, such as &quot;payments failure&quot;. Places you opened from the menu before show first under <strong>Recent</strong> (kept on this device, at most five). <strong>Recent runs</strong> lists the newest deployment runs with their result and age; choosing one opens that exact run. If runs can&apos;t be read, the menu says so and every destination still works.</p>
    <DocVideo src={`${M}/desktop-cmdk.mp4`} poster={`${M}/desktop-cmdk-poster.webp`} label="Searching runs and settings with the command menu" caption="Searching for payments runs, then jumping to Settings, without leaving the keyboard." />
   </Item>
   <Item title="Your first governed deploy, with its receipt, on Home" where="Desktop → Home, and the cockpit · for two weeks after a workspace's first deploy">
    <p>Home shows the first deploy that had a commit, with <strong>Download evidence pack</strong>: the same release evidence pack as the cockpit, covering who asked and who approved, checks and artifact digests, the change ticket and audit events, the audit seal and an offline verifier.</p>
    <DocFigure src={`${M}/desktop-home.webp`} width={1600} height={1000} alt="Desktop Home with the setup checklist and the first governed deploy card" caption="Home with the four setup steps and the first governed deploy of payments-api to Staging." />
   </Item>
   <Item title="AI calls in Settings" where="Desktop → Settings → AI → AI calls, and cockpit → AI & Agents → AI call log · owners and admins">
    <p>Every AI provider call V19 made for the workspace: engine, model, result, time taken and tokens in and out, with success rate and p50/p95 latency per engine. Filter by engine to find the one that timed out. The cockpit shows the same log.</p>
    <DocFigure src={`${M}/desktop-ai-calls.webp`} width={1600} height={1000} alt="The AI call log in desktop Settings" caption="Six calls across four engines; one incident triage call timed out after 30 seconds." />
   </Item>
   <Item title="Check for updates from Settings" where="Desktop → Settings → General → About this app">
    <p><strong>Check for updates</strong> asks right away instead of waiting for the six-hourly check. When a newer version is ready, <strong>Update and restart</strong> installs it in under a minute and V19 reopens where you left off. Every update is signature-checked before it installs. Copies from the Microsoft Store or a package manager update there instead. More in <Link href="/docs/desktop-install">Install the desktop app</Link>.</p>
    <DocFigure src={`${M}/desktop-updates.webp`} width={1600} height={1000} alt="Desktop Settings offering version 0.1.37" caption="Installed 0.1.36; the check found 0.1.37 ready to install. Version numbers are an example." />
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-access" kicker="December 5, 2026" title="Access, audit and evidence">
   <Item title="Just-in-time privileged access and break-glass" where="Cockpit → Privileged access and desktop → Settings → Team & security → Privileged access">
    <p>Ask for a higher role for 15 to 240 minutes with a reason and, if the policy says so, a ticket. Another owner or admin approves it (only an owner can approve admin access) and it ends on its own. Break-glass starts access at once for up to 60 minutes during an incident, without an approver, and is flagged for review afterwards. Full rules: <Link href="/docs/permissions-model#privileged-access">Just-in-time privileged access</Link>.</p>
    <DocVideo src={`${M}/cockpit-access.mp4`} poster={`${M}/cockpit-access-poster.webp`} label="Approving a time-limited admin request in the cockpit" caption="Alex approves Sam's 60-minute admin request with a note; it becomes active with its time left counting down, and last night's break-glass use waits for review." />
    <DocFigure src={`${M}/desktop-privileged-access.webp`} width={1600} height={1444} alt="Privileged access in desktop Settings" caption="The same requests, break-glass review and policy in the desktop app." />
   </Item>
   <Item title="Audit retention and legal holds" where="Cockpit → Audit & Security and desktop → Settings → Team & security → Audit · owners set retention">
    <p>Keep everything (the default) or 1 to 10 years. Shortening waits 7 days so one compromised owner can&apos;t remove history the same day. Removals go in whole sealed windows, are signed, and never touch anything under an active legal hold. Details: <Link href="/docs/audit-logs#retention">Retention and legal holds</Link>.</p>
    <DocFigure src={`${M}/desktop-retention.webp`} width={1600} height={578} alt="Retention set to 7 years with one active legal hold" caption="Seven-year retention with one active legal hold for a regulator inquiry." />
   </Item>
   <Item title="Evidence packs delivered on a schedule" where="Cockpit → Insights and desktop → Settings → Audit · owners and admins">
    <p>Pick DORA, SOX, SOC 2, PCI DSS, ISO 27001, HIPAA or HITRUST and monthly, quarterly or yearly. One hour into each new period V19 builds the pack for the one that ended, signs its digest, keeps a copy and can write it to your own S3, Azure Blob or Google Cloud Storage bucket. Details: <Link href="/docs/audit-logs#evidence-schedules">Deliver evidence packs on a schedule</Link>.</p>
    <DocFigure src={`${M}/desktop-evidence-schedules.webp`} width={1600} height={489} alt="Two evidence schedules, quarterly DORA and monthly SOX" caption="A quarterly DORA pack written to the compliance bucket and a monthly SOX pack kept in V19." />
   </Item>
   <Item title="SCIM works with Okta and Microsoft Entra ID as they really send it" where="Cockpit → Settings → Identity · for companies provisioning users">
    <p>V19&apos;s SCIM 2.0 service now accepts the request shapes Okta and Entra ID document sending, including Entra&apos;s URN paths, path-less replaces and lowercase operation keys, which were refused before. Set-up: <Link href="/docs/sso-setup">Set up company sign-in</Link>.</p>
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-trust" kicker="December 5, 2026" title="Trust Center and status page">
   <Item title="What changed since your last review" where="visionxixlabs.com/trust/changes · public">
    <p>Enter the date of your last vendor review to see every security update, subprocessor change and document revision since, with a CSV for your file. See <Link href="/docs/trust-center#changes">the Trust Center guide</Link>.</p>
    <DocFigure src={`${M}/trust-changes.webp`} width={1600} height={1000} alt="Trust Center changes since December 3" caption="26 changes published since December 3, 2026." />
   </Item>
   <Item title="Questionnaire assistant, review pack and trust profile" where="visionxixlabs.com/trust · public">
    <p>Paste your questionnaire to match each question to a published answer, download every document in one ZIP with a SHA-256 manifest, or import the whole Trust Center as JSON at <code>/trust/profile.json</code>. Nothing new is claimed: no certifications, and self-assessments are marked as not audited. See <Link href="/docs/trust-center">the Trust Center guide</Link>.</p>
    <DocFigure src={`${M}/trust-questionnaire.webp`} width={1600} height={1075} alt="Questionnaire assistant results" caption="Five example questions, each matched to published text with a source link." />
   </Item>
   <Item title="Try to tamper with the audit trail" where="visionxixlabs.com/security · public, interactive">
    <p>Change who approved a deploy, delete an event, or rewrite a seal, and see which hourly seal stops verifying. <Link href="/security#tamper-test">Try it on the Security page</Link>.</p>
   </Item>
   <Item title="Status emails you control, maintenance that runs itself, and status webhooks" where="visionxixlabs.com/status · anyone; webhooks for workspaces">
    <p>Subscribe with double opt-in, choose which components you hear about, and get maintenance notices before, at the start and at the end of each window. Workspaces can route the same events to their own endpoints with <code>status.incident_updated</code> and <code>status.maintenance_updated</code>. See <Link href="/docs/status-notifications">Status page notifications</Link>.</p>
   </Item>
  </DocSection>

  <DocSection id="2026-12-05-delivery" kicker="December 5, 2026" title="Delivery, APIs and AI">
   <Item title="Pipeline speed and cancelling replaced runs" where="Cockpit → Runs and desktop → Deployments → Runs → Speed · owners and admins turn it on">
    <p>The Pipeline speed card shows how long your GitHub Actions runs wait for a runner compared with how long they run. Turn on <strong>Cancel replaced runs automatically</strong> per repository and V19 cancels older queued or running runs of the same workflow, branch and event when a newer one starts. Schedules and manual runs never count, and a default-branch run already in progress is never cancelled.</p>
   </Item>
   <Item title="Branch deploy rules and release signals in the cockpit" where="Cockpit → Governance → Branch deploy rules, Integrations → Release signals · owners and admins">
    <p>Setup that only the desktop app could do now also works in the browser, through the same server checks. Production rules still need a merged pull request, passing tests and promotion from an earlier environment. Release signals connect any of 26 read-only monitoring, incident, error, flag, GitOps and CI tools; secrets are never shown again after saving.</p>
   </Item>
   <Item title="Usage API for FinOps tools" where="GET /api/v1/usage · read-only key with the usage:read scope">
    <p>Pull AI usage per call (provider, model, tokens, settled cost) or the month&apos;s totals by day and model into your cost tools, as JSON or CSV. See <Link href="/docs/usage-billing">Usage and billing</Link>.</p>
   </Item>
   <Item title="Agent: web research with sources, and a mic that works everywhere" where="Desktop → Agent">
    <p>The Agent can research the web and shows its sources beside the answer. The mic falls back to recording a clip and transcribing it through the AI Gateway when the system speech service isn&apos;t available; the text lands in the message box for you to review and nothing is sent on its own. Each clip is one governed AI call under your workspace&apos;s AI policy and is never stored. See <Link href="/docs/surfaces">Product surfaces</Link>.</p>
   </Item>
   <Item title="V19 Hosting: deploy a folder, one-click databases, web analytics" where="vxl host deploy · Control → Hosting">
    <p>Deploy a folder from the command line with <code>vxl host deploy . --app web</code> (secrets files and build caches are left out), add Postgres 17 or Redis 7 on the server&apos;s private network with one click, and see page views without a third-party script. See <Link href="/docs/releaseops#hosting">V19 Hosting</Link>.</p>
   </Item>
  </DocSection>
  <DocFooterNav />
 </>;
}

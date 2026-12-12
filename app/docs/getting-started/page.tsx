import type { Metadata } from "next";
import Link from "next/link";
import { releaseIntakeExample } from "@/lib/docs/releaseIntakeExample";
import { GOVERNED_JOURNEY, GOVERNED_JOURNEY_AVAILABILITY, governedJourneyStageAnchor } from "@/lib/desktop/governedJourney";
import {
    Callout,
    DocFeedback,
    DocFooterNav,
    DocHeader,
    DocSection,
    Step,
    TrustGrid, DocFigure } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
    title: "Getting started — V19 Documentation",
    description: "Download, install, authenticate, and configure V19 for your first guided workflow.",
};

export default function GettingStartedPage() {
    return (
        <>
            <DocHeader
                kicker="Start here"
                title="Getting started with V19"
                summary="Download the desktop application, verify the installer, complete browser-assisted desktop authentication, and configure only the integrations your workflow needs."
            />

            <Callout variant="safe" title="Desktop workflows and the web companion">
                Use the desktop app for the operational workflows described in this guide. The website provides product information, documentation, a sample-data sandbox, and verified release downloads. Its signed-in web companion also provides profile, help, provider consent, and connection context, subject to workspace access and enabled features. Browser-assisted desktop pairing signs you into the app; it does not execute an operation.
            </Callout>

            <Callout variant="safe" title="The short version">
                <Link href="/start">Start free</Link> shows the whole path with the time each step takes: install the app (about 2 minutes), choose Create account in the app (about 1 minute), then Get set up walks you through connecting GitHub, creating Staging and Production, your first deploy and adding an approver (about 6 minutes). Accounts are created from the app so your first sign-in is tied to your own device; a sign-up link opened in a browser explains this on the same page.
            </Callout>

            <Callout variant="safe" title="See it work first: three sample scenarios">
                After you sign up, Overview&apos;s Get set up shows the one next step with its button, how long it takes and the minutes left for all four, and offers <Link href="/control/first-deploy">the sample first deploy</Link> (also on the desktop app&apos;s Home). Pick a scenario: an approved release (deploy to staging, request production, watch V19 refuse your own approval, approve as a second sample person), a bad release that fails its production health check and rolls itself back, or a change freeze that refuses production until the release manager lifts it. Each pipeline step shows its state as a shape (a check, a cross, a spinner or a dashed circle), so it reads the same in any theme. Each ends with a hash-chained receipt, one click away with See the receipt: Verify the chain recomputes it, Tamper with the record shows verification catching an edited event, and What an auditor can check maps the events to change-management controls. Below the receipt, Now do it for real shows your workspace&apos;s own setup steps and links to <Link href="/control/setup">the setup guide</Link>, where an owner or admin can connect GitHub, create Staging and Production (Production gets a one-approver rule) and invite an approver from one page. After your first real deploy, the guide and Overview show Your first governed deploy with a link to download its receipt: the release evidence pack for that commit. The sample uses sample data only: nothing is deployed, and the one workspace record is an audit note that you finished it.
            </Callout>
            <DocFigure src="/docs/walkthrough/first-deploy-1-staging.webp" alt="Step 1 of the sample first deploy: deploy payments-api v2.4.0 to staging" caption="Step 1: ship the new version to staging. Sample service and people; nothing is deployed." width={1600} height={796} />
            <DocFigure src="/docs/walkthrough/first-deploy-2-request.webp" alt="Step 2: v2.4.0 passed staging and can be requested for production" caption="Step 2: the version passed staging, so production can be requested. Production waits for a second person." width={1600} height={807} />
            <DocFigure src="/docs/walkthrough/first-deploy-3-self-approval.webp" alt="Step 3: the production request waits for approval" caption="Step 3: the request is waiting. Try approving it as the person who asked." width={1600} height={865} />
            <DocFigure src="/docs/walkthrough/first-deploy-4-refused.webp" alt="Step 4: V19 refuses the self-approval and asks for a second person" caption="Step 4: your own approval is refused and recorded in the audit trail. Approve as the sample release manager instead." width={1600} height={916} />
            <DocFigure src="/docs/walkthrough/first-deploy-6-receipt.webp" alt="Step 6: the deployed release with a verified hash-chained receipt" caption="Step 6: checks, deploy and health check passed. The receipt chains every event with SHA-256; Verify the chain recomputes it." width={1600} height={1993} />
            <DocFigure src="/docs/walkthrough/first-deploy-7-tampered.webp" alt="The receipt after one event was edited: verification fails at that exact event" caption="Tamper with the record rewrites one event so it says the requester approved his own release. Verify the chain names the exact event that no longer matches." width={1600} height={1682} />
            <DocFigure src="/docs/walkthrough/first-deploy-bad-release.webp" alt="Bad release scenario: production health check fails and v2.3.0 is restored automatically" caption="Bad release, caught: the health check fails in production and V19 puts the last good version back with no one pressing a button." width={1600} height={1945} />
            <DocFigure src="/docs/walkthrough/first-deploy-freeze-refused.webp" alt="Change freeze scenario: a production request is refused while the freeze is on" caption="Change freeze: production refuses new releases until the release manager lifts the freeze. The refusal is in the audit trail." width={1600} height={885} />

            <DocFigure src="/docs/cockpit/overview.webp" alt="The Overview page in the V19 cockpit in a browser" caption="The cockpit Overview, shown for a new sample workspace. Your workspace shows its own records and the controls your role allows." width={1600} height={1000} />
            <DocSection id="prereqs" title="Prerequisites" kicker="00 · Before you begin">
                <ul className="list-disc list-inside space-y-1.5 text-zinc-400">
                    <li>A supported macOS, Windows, or Linux system listed on the <Link href="/download">download page</Link></li>
                    <li>Permission to install software on the workstation</li>
                    <li>HTTPS access to the configured V19 API and any integrations you enable</li>
                    <li>An organization identity and connector accounts supplied by your administrator</li>
                </ul>
            </DocSection>

            <DocSection id="install" title="Step 1 — Download and install" kicker="01">
                <Step number={1} title="Choose a manifest-backed installer">
                    <p>
                        Open <Link href="/download">Download V19</Link>. Choose the architecture that matches your device. When a verified installer is available, its download link opens the matching file. A check availability link asks the service to look up the current release for that platform.
                    </p>
                </Step>
                <Step number={2} title="Check release and signing information">
                    <p>
                        Confirm the displayed version and read the platform-specific signing or notarization status. Detached GPG signatures verify release origin, but they do not replace operating-system code signing. Follow your organization&apos;s software-installation policy.
                    </p>
                </Step>
                <Step number={3} title="Install and launch">
                    <p>
                        Follow the <Link href="/docs/desktop-install">desktop installation guide</Link> for macOS, Windows, or Linux. On Windows, the simplest route is <a href="https://apps.microsoft.com/detail/9NT5CQGD24GL" className="underline underline-offset-2">V19 Studio in the Microsoft Store</a>, which Microsoft signs and updates. The macOS builds are signed and notarized by Apple. If your operating system still warns you, follow your organization&apos;s policy before going further.
                    </p>
                </Step>
            </DocSection>

            <DocSection id="authenticate" title="Step 2 — Authenticate the desktop" kicker="02">
                <Step number={1} title="Start browser sign-in from V19">
                    <p>
                        The app opens a short-lived pairing flow in your browser. Sign in with the organization identity your administrator configured, review the request, and approve it.
                    </p>
                </Step>
                <Step number={2} title="Return to the installed application">
                    <p>
                        V19 polls the pairing status and receives a scoped desktop session after approval. A failed, expired, or rejected request remains visible and must not be reported as connected.
                    </p>
                </Step>
            </DocSection>

            <DocSection id="configure" title="Step 3 — Configure integrations" kicker="03">
                <Step number={1} title="Begin with an empty workspace">
                    <p>
                        A fresh installation should show useful empty states. Add only the repositories, applications, environments, clients, and connectors required for the deployment workflow you intend to run.
                    </p>
                </Step>
                <Step number={2} title="Grant least-privilege access">
                    <p>
                        Begin with the GitHub App and select only the repositories required for your workflow. AWS ECS delivery additionally requires a configured environment target and OIDC role. Other integrations remain unavailable until their server registration and live validation succeed.
                    </p>
                </Step>
                <Step number={3} title="Already have pipelines? Import them">
                    <p>
                        Under <strong>Import</strong> in the cockpit, paste a Harness pipeline YAML, an Octopus deployment process (Config-as-Code OCL or API JSON), a GitHub Actions workflow, a .gitlab-ci.yml or a declarative Jenkinsfile. V19 previews the environments, approvals and steps it found and creates the environments for you. An approval carries over to every environment it held in the source, a production environment always gets at least one approval, and anything V19 doesn&apos;t import (lifecycles, channels, tenants, variables, retention) is listed under <em>Set up by hand</em>. Your first Harness or Octopus import that deploys somewhere makes production services free for 6 months once service charges apply. See <a href="/switch">Moving from Harness or Octopus</a>.
                    </p>
                </Step>
                <Step number={4} title="Test each connector">
                    <p>
                        First check whether desktop enrollment is enabled for that provider and workspace. If the app labels setup blocked, it will not request provider secrets; an administrator must complete the scoped connector-management setup. A successful status must come from a real configured integration response—sample connectors and the website sandbox are never presented as live.
                    </p>
                </Step>
            </DocSection>

            <DocSection id="workflow" title="Step 4 — Complete a deployment workflow" kicker="04">
                <p>{GOVERNED_JOURNEY_AVAILABILITY}</p>
                {GOVERNED_JOURNEY.map((stage, index) => (
                    <Step key={stage.id} id={governedJourneyStageAnchor(stage)} number={index + 1} title={stage.title}>
                        <p>{stage.detail}</p>
                    </Step>
                ))}
                <p>In desktop builds containing this guide, Documentation provides buttons to open each of these screens. Missing credentials, policy approval or provider validation remain blockers.</p>
                <ol className="list-decimal list-inside space-y-2 text-zinc-400">
                    <li>For an everyday change, choose <strong>Deploy</strong> in Deployments. For a release that needs a change window, named owners and a rollback plan, open <strong>Tickets → Change requests</strong>, choose <strong>Plan a release</strong> and capture its operational context. Once submitted, it appears in <strong>Deployments → Calendar</strong> until its window ends.</li>
                    <li>Resolve readiness checks, missing permissions, and dependencies.</li>
                    <li>Generate or select the versioned playbook.</li>
                    <li>Collect required approvals and separation-of-duties decisions.</li>
                    <li>Run it step by step; a step that can<li>Follow guided execution; unavailable or failed adapters remain explicit.</li>apos;t run or fails stays on screen with the reason.</li>
                    <li>Run validation or schedule deferred validation with an owner.</li>
                    <li>Collect evidence, review audit history, and close only when exit criteria pass.</li>
                </ol>
                <p>
                    For the released AWS ECS path, approval dispatches the GitHub Actions workflow in your own repository. If a connection isn&apos;t set up, V19 says so and stops instead of showing a success.
                </p>
            </DocSection>

            <DocSection id="example-plan-metadata" title="Example plan metadata">
                <p>
                    This illustrative release intake excerpt records an application, environment, source branch, pending pull request approval, and rollback availability.
                    A complete release request also needs its scoped inputs and evidence. Review all required approvals before execution.
                </p>
                <pre tabIndex={0} role="region" aria-label="Example release intake metadata" className="overflow-x-auto rounded-lg border border-white/10 bg-black/30 px-4 py-3 text-sm leading-relaxed focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-zinc-300">
                    <code>{releaseIntakeExample}</code>
                </pre>
            </DocSection>

            <DocSection id="trust" title="Trust questions for first launch" kicker="05 · Verify before use">
                <TrustGrid
                    items={[
                        { question: "Where does the product run?", answer: "Operational product screens run in the installed V19 application. The public site distributes and documents it." },
                        { question: "Why did a browser open?", answer: "The browser is used to authenticate and approve a scoped desktop pairing request. It is not the production application." },
                        { question: "What happens without credentials?", answer: "The relevant connector remains disconnected or unavailable. It must not silently return a mock success." },
                        { question: "Can the sandbox touch production?", answer: "No. The website sandbox uses labeled fictional sample data and cannot execute production operations." },
                        { question: "How are updates installed?", answer: "In the app. V19 checks for a signed update every few hours and shows it at the top of the window; nothing installs until you click. Settings has Check for updates and a way back to the previous version. Copies from the Microsoft Store or a package manager are updated there instead." },
                        { question: "What should I do when a step fails?", answer: "Keep the failure visible and preserve its evidence. Inspect supported read-only recovery first. Do not resend an uncertain or consumed action; retry only when that workflow explicitly permits it and current checks and required approvals are satisfied." },
                    ]}
                />
            </DocSection>

            <DocSection id="next" title="Next steps">
                <ul className="space-y-2">
                    <li>
                        <Link href="/docs/desktop-install" className="text-zinc-300 hover:text-zinc-200 font-medium">→ Desktop installation details</Link>
                    </li>
                    <li>
                        <Link href="/docs/aws-setup" className="text-zinc-300 hover:text-zinc-200 font-medium">→ AWS setup and permissions</Link>
                    </li>
                    <li>
                        <Link href="/demo" className="text-zinc-300 hover:text-zinc-200 font-medium">→ Explore the isolated product sandbox</Link>
                    </li>
                </ul>
            </DocSection>

            <DocFooterNav />
            <DocFeedback />
        </>
    );
}

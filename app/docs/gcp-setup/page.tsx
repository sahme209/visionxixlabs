import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFeedback, DocFooterNav, DocHeader, DocSection, TrustGrid, DocFigure } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
    title: "GCP setup — V19 Documentation",
    description: "Deploy to Google Cloud through workflows in your own repository, read Google Cloud signals for release verification, and connect a Google Cloud project for inventory (preview).",
};

export default function GcpSetupPage() {
    return (
        <>
            <DocHeader
                kicker="Connect a cloud · Google Cloud"
                title="Google Cloud setup."
                summary="There are three separate Google Cloud connections. Deploying to Google Cloud and reading Google Cloud signals are available today. The Google Cloud account connection used for inventory is in preview."
            />
            <Callout variant="info" title="Which connection do you need?">
                To ship releases to Google Cloud, you only need the deployment workflow in section 01. The inventory connection in section 03 is optional and in preview.
            </Callout>
            <DocFigure src="/docs/desktop/apps-and-skills.webp" alt="The Apps and Skills view listing cloud connections" caption="Apps & Skills lists AWS, Azure and Google Cloud connections with their recorded state. Sample data." width={1600} height={1067} />
            <DocSection id="deploy" title="Deploy to Google Cloud" kicker="01 · Available">
                <p>In the web cockpit, <strong>Control → Services</strong> generates a GitHub Actions workflow for Google Cloud Run, Cloud Functions or Compute Engine instance groups. You commit it to your repository. It signs in to Google Cloud with workload identity federation you configure, so V19 stores no Google Cloud keys, and it rolls back by itself when the new version is unhealthy.</p>
                <p>V19 dispatches that workflow only after the environment&apos;s change windows, checks and approvals pass, then records the run, its logs link and its result. See <Link href="/docs/releaseops#workflow-targets">deployment targets</Link>.</p>
            </DocSection>
            <DocSection id="signals" title="Read Google Cloud signals" kicker="02 · Available">
                <p>Artifact Registry (or gcr.io) gives a read-only image feed through workload identity federation, optionally impersonating a service account, so no key is stored. Connect them in the desktop app under <strong>Settings → Release signals</strong>. V19 only reads; it never changes anything in Google Cloud. See <Link href="/docs/releaseops#release-signals">release signals</Link>.</p>
            </DocSection>
            <DocSection id="inventory" title="Connect a Google Cloud project for inventory" kicker="03 · Preview">
                <p>In the desktop app, an owner or admin enters a project ID and a service-account credential with viewer roles. V19 checks the credential format and shows a preview inventory for it; it does not yet confirm access with Google Cloud.</p>
                <p>This connection is in preview and has not yet been tested against a customer project. If anything it needs is missing, V19 shows the connection as unavailable rather than guessing. It is read-only: V19 makes no changes through it, and the Agent does not scan your project.</p>
            </DocSection>
            <DocSection id="trust" title="Common questions" kicker="04">
                <TrustGrid
                    items={[
                        { question: "Can V19 deploy to Google Cloud today?", answer: "Yes, through the workflow in your own repository (section 01). The workflow does the deploying; V19 decides when it may run and records the result." },
                        { question: "Does V19 hold Google Cloud write credentials?", answer: "No. Deployments sign in with workload identity federation that you configure and can revoke at any time." },
                        { question: "Is the inventory connection live?", answer: "It is in preview. It reads a limited first page of resources and labels the result incomplete." },
                        { question: "What does a missing credential show?", answer: "Disconnected or unavailable, never a made-up success." },
                    ]}
                />
                <p className="mt-4">Download V19 from <Link href="/download">the download page</Link>.</p>
            </DocSection>
            <DocFooterNav />
            <DocFeedback />
        </>
    );
}

import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFeedback, DocFooterNav, DocHeader, DocSection, TrustGrid, DocFigure } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
    title: "Azure setup — V19 Documentation",
    description: "Deploy to Azure through workflows in your own repository, read Azure signals for release verification, and connect a Azure subscription for inventory (preview).",
};

export default function AzureSetupPage() {
    return (
        <>
            <DocHeader
                kicker="Connect a cloud · Azure"
                title="Azure setup."
                summary="There are three separate Azure connections. Deploying to Azure and reading Azure signals are available today. The Azure account connection used for inventory is in preview."
            />
            <Callout variant="info" title="Which connection do you need?">
                To ship releases to Azure, you only need the deployment workflow in section 01. The inventory connection in section 03 is optional and in preview.
            </Callout>
            <DocFigure src="/docs/desktop/apps-and-skills.webp" alt="The Apps and Skills view listing cloud connections" caption="Apps & Skills lists AWS, Azure and Google Cloud connections with their recorded state. Sample data." width={1600} height={1067} />
            <DocSection id="deploy" title="Deploy to Azure" kicker="01 · Available">
                <p>In the web cockpit, <strong>Control → Services</strong> generates a GitHub Actions workflow for Azure App Service, Azure Container Apps or Azure Functions. You commit it to your repository. It signs in to Azure with a Microsoft Entra federated credential you configure, so V19 stores no Azure keys, and it rolls back by itself when the new version is unhealthy.</p>
                <p>V19 dispatches that workflow only after the environment&apos;s change windows, checks and approvals pass, then records the run, its logs link and its result. See <Link href="/docs/releaseops#workflow-targets">deployment targets</Link>.</p>
            </DocSection>
            <DocSection id="signals" title="Read Azure signals" kicker="02 · Available">
                <p>Azure Monitor alerts count in release verification, and Azure Container Registry gives a read-only image feed. Both use a Microsoft Entra federated credential (Monitoring Reader or AcrPull), so no key is stored. Connect them in the desktop app under <strong>Settings → Release signals</strong>. V19 only reads; it never changes anything in Azure. See <Link href="/docs/releaseops#release-signals">release signals</Link>.</p>
            </DocSection>
            <DocSection id="inventory" title="Connect a Azure subscription for inventory" kicker="03 · Preview">
                <p>In the desktop app, an owner or admin enters an existing service principal (tenant, subscription, client ID and secret) in <strong>Settings → Integrations</strong>. V19 checks it against Azure, then stores the secret encrypted for your workspace; the desktop app does not keep it. Inventory reads up to 100 resource groups from the first page and is always labeled incomplete; VMs, storage, security and cost are not covered yet. Disconnecting deletes V19&apos;s stored credential; to revoke access fully, also remove the service principal&apos;s role or secret in Azure.</p>
                <p>This connection is in preview and has not yet been tested against a customer subscription. If anything it needs is missing, V19 shows the connection as unavailable rather than guessing. It is read-only: V19 makes no changes through it, and the Agent does not scan your subscription.</p>
            </DocSection>
            <DocSection id="trust" title="Common questions" kicker="04">
                <TrustGrid
                    items={[
                        { question: "Can V19 deploy to Azure today?", answer: "Yes, through the workflow in your own repository (section 01). The workflow does the deploying; V19 decides when it may run and records the result." },
                        { question: "Does V19 hold Azure write credentials?", answer: "No. Deployments sign in with a Microsoft Entra federated credential that you configure and can revoke at any time." },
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

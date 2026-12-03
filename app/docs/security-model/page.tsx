import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFeedback, DocFooterNav, DocHeader, DocSection, DocFigure } from "@/components/docs/DocPrimitives";
import { ArchitectureMap } from "@/components/docs/ArchitectureMap";

export const metadata: Metadata = {
  title: "Security model — V19 Documentation",
  description: "How V19 handles sign-in, connectors, secrets, workspace isolation, audit and compliance today, with its known limits.",
};

export default function SecurityModelPage() {
  return (
    <>
      <DocHeader
        kicker="Trust & security"
        title="The current V19 security model."
        summary="How sign-in, connectors, secrets, workspace isolation and the audit log work today, and what has not been independently tested yet."
      />

      <Callout variant="warning" title="Current release boundary">
        Every V19 deployment runs as a GitHub Actions workflow in your own repository and signs in to your cloud (AWS, Azure or Google Cloud) with OIDC you configure, so V19 holds no long-lived cloud write keys. Terraform runs in your CI, never in V19. No independent certification is claimed; see the <Link href="/trust">Trust page</Link> for the self-assessment and vendor documents.
      </Callout>

      <ArchitectureMap />

      <DocFigure src="/docs/cockpit/audit-security.webp" alt="The Audit and security page in the V19 cockpit" caption="Audit & security in the cockpit, shown for a new sample workspace." width={1600} height={1000} />
      <DocSection id="authentication" title="Sign-in and sessions" kicker="01 · Identity">
        <p>You sign in to the web cockpit with email and password, Google, GitHub or your company&apos;s single sign-on (OIDC or SAML), with multi-factor authentication available. The desktop app signs in through your browser: you approve a one-time, expiring request there, and the app receives a scoped session that it keeps in the operating system&apos;s keychain. Owners can require company sign-in for verified domains and choose how long a browser sign-in lasts.</p>
      </DocSection>

      <DocSection id="connectors" title="Connector permissions" kicker="02 · Providers">
        <p>Each connector shows whether it is live or in preview on the <Link href="/integrations">integrations page</Link>. GitHub access goes through the V19 GitHub App and is scoped to the repositories you choose. Monitoring, incident and CI connectors are read-only. Cloud deployments sign in through OIDC roles you create; the Azure and Google Cloud account connections used for inventory are in preview.</p>
        <p>Repository visibility, pull-request approval, merge authority, workflow dispatch, environment approval, release publication, and change management are distinct permissions. Each server-side action must enforce its own authorization.</p>
      </DocSection>

      <DocSection id="secrets" title="Secret handling" kicker="03 · Data handling">
        <p>Connector credentials and your own AI provider keys are encrypted with AES-256-GCM before they are stored. Common secret formats (cloud keys, tokens, private keys) are masked before they are stored or sent in notifications. Configuration variables can hold a reference such as <code>secret://vault/path#field</code> instead of a value, so your CI reads the secret at run time from your own secrets manager. Masking catches common formats, not every possible secret, so avoid pasting secrets into free-text fields.</p>
      </DocSection>

      <DocSection id="tenants" title="Tenant boundaries" kicker="04 · Isolation">
        <p>Every request is checked against your workspace, and records are stored per workspace. This has not yet been tested by an independent party.</p>
      </DocSection>

      <DocSection id="audit" title="Audit and evidence" kicker="05 · Evidence">
        <p>Governed actions record who acted, what was decided, why, when and what happened. Owners can verify the audit log&apos;s integrity in Trust tools, export it, or stream it to a SIEM through the read-only audit API. An audit record is evidence for your own program; it is not an independent auditor&apos;s attestation.</p>
      </DocSection>

      <DocSection id="retention" title="Retention, deletion, and recovery" kicker="06 · Lifecycle">
        <p>Audit records are kept for the life of the workspace, and the database is backed up by our hosting provider. Owners can download all workspace data as JSON from Audit &amp; Security. Deleting a workspace is done on request through support; customer-configurable retention is not offered yet.</p>
      </DocSection>

      <DocSection id="compliance" title="Compliance posture" kicker="07 · Assurance">
        <ul className="list-disc list-inside space-y-1.5 text-zinc-400 ml-1">
          <li>No SOC 2, ISO 27001, HIPAA, or other independent certification is currently claimed.</li>
          <li>Control-mapping code is a product feature, not a certification or active audit.</li>
          <li>A <a href="/trust/dpa" className="text-zinc-200 underline underline-offset-2">DPA template</a> is published and binds once both parties sign. No BAA or data-residency commitment is offered. V19 is not suitable for health data (PHI) or cardholder data.</li>
          <li>Written security policies, a SOC 2 self-assessment and a CSA STAR Level 1 self-assessment are on the <a href="/trust" className="text-zinc-200 underline underline-offset-2">Trust Center</a>; none of them is an independent audit.</li>
          <li>Customers remain responsible for their own legal, risk, and compliance decisions.</li>
        </ul>
      </DocSection>

      <DocSection id="self-hosted" title="Run V19 on your own servers (preview)" kicker="08 · Deployment">
        <p>The repository includes a self-hosted kit in <code>deploy/self-hosted</code>: a container image for the web app and API, PostgreSQL, a one-time database migration step and an optional local AI service (Ollama). Copy <code>.env.example</code> to <code>.env</code>, set a database password, the public address and two long random secrets, then run <code>docker compose up -d --build</code>. The app listens on port 3000 on the host; put your own TLS reverse proxy in front of it. Use the cockpit and the Agent service through the browser; the desktop app currently connects only to visionxixlabs.com.</p>
        <p>For an environment without internet access, build the image where you have access, move it with <code>docker save</code> and <code>docker load</code>, and use the local AI profile so no model provider is contacted. Connectors to cloud services (GitHub, AWS and others) still need network access to those services. This is a preview: sign-in providers, email, billing and backups are yours to configure, and a deployment-specific security review is still needed.</p>
      </DocSection>

      <DocFooterNav />
      <DocFeedback />
    </>
  );
}

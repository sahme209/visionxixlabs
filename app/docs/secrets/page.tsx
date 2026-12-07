import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "V19 Secrets — V19 Documentation",
 description: "Secrets tied to the releases that used them: versions, governed changes, rotation reminders and which workloads still run an old value.",
 alternates: { canonical: "/docs/secrets" },
};

const M = "/docs/whats-new/2026-12-07";
const a = "underline underline-offset-2";

export default function SecretsDocsPage() {
 return <>
  <DocHeader kicker="Configure delivery" title="V19 Secrets: which release used which secret"
   summary="V19 Secrets stores the secrets your deployments, V19 Hosting apps, batch flows and test jobs need. Every change to one is a governed change, and every workload records the version it received, so you can tell when a rotation is really finished." />
  <DocGlance items={[
   { label: "Where", text: <>Change secrets in the cockpit under Secrets. Read them in the desktop app, Deployments → Secrets.</> },
   { label: "Who", text: "Owners and admins add, rotate, restore and delete. A production change waits for a second person." },
   { label: "Never", text: "No page, API or person can read a value back. Only workloads receive values, when they run." },
   { label: "Cost", text: "Included, up to 200 secrets per workspace." },
  ]} />
  <Callout variant="info" title="Beside Vault and the cloud secret managers">The Vault, AWS Secrets Manager, Azure Key Vault, GCP Secret Manager, Doppler and 1Password integrations stay the default. Keep using <code>secret://</code> references to them exactly as before.</Callout>
  <DocFigure src={`${M}/secrets.webp`} width={1600} height={1068} alt="Desktop Deployments, Secrets tab: counts for rotation overdue, due within 7 days, workloads on an old version and waiting for approval, then four secrets with their version, fingerprint and state" caption="Deployments → Secrets in the desktop app: what is overdue, what still runs an old version, and what waits for approval. Sample data." />

  <DocSection id="why" kicker="01" title="What it tells you that a secret store can't">
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Which release used which value.</strong> Every deployment, Hosting rollout, batch run and test job records the secret version it received. A secret&apos;s page lists each workload and the version it still runs.</li>
    <li><strong>Whether a rotation is finished.</strong> V19 marks it complete only when no workload seen in the last 30 days still runs an older version. Revoke the old key after that, not before.</li>
    <li><strong>Who approved a production change.</strong> A change is a request that follows the environment&apos;s freezes, change windows and approval rules. Production always needs one other person.</li>
    <li><strong>Whether production shares a value with development.</strong> Each value gets a keyed fingerprint. If a production value equals a non-production one, the page says so without anyone seeing either value.</li>
   </ul>
  </DocSection>

  <DocSection id="change" kicker="02" title="Add, rotate, restore or delete">
   <p>In the cockpit, open <strong>Secrets</strong> (<code>/control/secrets</code>). A secret is for one environment or for every environment; one shared by every environment follows production&apos;s rules. Each new value becomes a numbered version. Restore an earlier version within 30 days; after that only its fingerprint is kept.</p>
   <p>Set <strong>Rotate every N days</strong> (1 to 730) and owners and admins get one email when a rotation is due. A request that is blocked, rejected or expires is kept with the reason, and the value waiting in it is wiped.</p>
  </DocSection>

  <DocSection id="workloads" kicker="03" title="How workloads get values">
   <ul className="list-disc space-y-1 pl-5">
    <li><strong>Deployments</strong> read them through the deployment&apos;s secrets endpoint, as before.</li>
    <li><strong><Link href="/docs/hosting" className={a}>V19 Hosting</Link></strong> rollouts receive the app&apos;s secrets.</li>
    <li><strong><Link href="/docs/v19-batch" className={a}>V19 Batch</Link></strong> flows list <code>secrets</code>; each run gets them as environment variables (<code>db_password</code> becomes <code>DB_PASSWORD</code>).</li>
    <li><strong><Link href="/docs/runners" className={a}>V19 Runner</Link></strong> jobs get only secrets shared by every environment, and only for pushes to the default branch. Never a pull request, never production&apos;s own values.</li>
   </ul>
   <p>The V19 agent masks every received value as <code>***</code> in the log lines it sends back.</p>
  </DocSection>

  <DocSection id="limits" kicker="04" title="Not built yet">
   <p>Short-lived database credentials (as Vault issues them), syncing values out to another secret store, and reading values from the CLI or SDKs. The last one is on purpose: only workloads receive values.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}

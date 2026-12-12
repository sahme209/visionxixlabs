import type { Metadata } from "next";
import Link from "next/link";
import { Callout, CodeBlock, DocFigure, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Deploy processes, releases and lifecycles — V19 Documentation",
 description: "Write a deploy as ordered steps, checked when you save. Changing the process for production needs approval. Releases are snapshots that can't change and move through environments only on proof.",
 alternates: { canonical: "/docs/deploy-processes" },
};

const M = "/docs/whats-new/2026-12-12";
const a = "underline underline-offset-2";

export default function DeployProcessesDocsPage() {
 return <>
  <DocHeader kicker="Configure delivery" title="Deploy processes: the steps a deploy runs, governed like the deploy"
   summary="A deploy process is the list of steps a deploy runs, in order, and where each one runs. V19 checks it when you save, asks for approval when a change affects production, and shows exactly what will run in each environment before anything does." />
  <DocGlance items={[
   { label: "Where", text: "Cockpit → Delivery → Deploy processes. Releases and lifecycles are a tab on the same page." },
   { label: "Who", text: "Owners and admins edit and make releases. Every member can read." },
   { label: "Never", text: "A release never changes after it is made, and a phase never opens on something V19 couldn't read." },
   { label: "Cost", text: "Included. Steps run on your own V19 Runner server." },
  ]} />
  <Callout variant="info" title="How far this has been tested">Processes and releases run in V19&apos;s automated tests. A release has not yet been seen running on a customer&apos;s server, so treat your first one as a trial in a non-production environment.</Callout>
  <DocFigure src={`${M}/deploy-processes.webp`} width={1600} height={1068} alt="Cockpit Deploy processes: the payments-api process with five steps, a manual intervention and a health check" caption="A process is steps in order. Each step says where it runs and what happens if it fails. Sample data." />

  <DocSection id="steps" kicker="01" title="Write the steps">
   <p>A step is a script (Bash or PowerShell), a health check, a wait, a manual intervention or a <Link href="#fill-config-files" className={a}>Fill config files</Link> step. For each one you choose:</p>
   <ul className="list-disc space-y-2 pl-5">
    <li><strong>When it starts</strong>: after the step before, or in parallel with it.</li>
    <li><strong>When it runs</strong>: on success, only after a failure, always, or when a condition is true.</li>
    <li><strong>Where</strong>: every environment, only some, or all but some, by name, tier or tag.</li>
    <li><strong>If it fails</strong>: stop the deploy, ask a person, or carry on. A required step can&apos;t be skipped and can&apos;t carry on after failing.</li>
    <li><strong>A time limit</strong>, from 1 to 720 minutes.</li>
   </ul>
   <p>Start from one of 15 built-in templates (Helm upgrade, apply Kubernetes manifests, redeploy an ECS service, PostgreSQL migrations, Terraform plan and apply, smoke test, post to Slack and more) or save your own. A sensitive template setting takes only a <Link href="/docs/secrets" className={a}>V19 Secrets</Link> reference, never a pasted value.</p>
   <p>A step passes a value to later steps by printing it:</p>
   <CodeBlock language="bash">{`echo "##v19[set-output name=IMAGE_TAG]$TAG"
# a later step reads it as #{steps.build.outputs.IMAGE_TAG}`}</CodeBlock>
  </DocSection>

  <DocSection id="variables" kicker="02" title="Variables that change by environment and step">
   <p>With no step selected, the editor shows <strong>Variables</strong>. Each one has a name, a value and a scope: which environments it applies to (by name, tier or tag) and, if you want, which steps. Steps read a variable as <code>{"#{vars.NAME}"}</code>, and it is also set as an environment variable in each step it reaches, where it wins over the workspace&apos;s own variables.</p>
   <ul className="list-disc space-y-2 pl-5">
    <li><strong>The most specific one wins</strong>: a step scope beats any environment scope, an environment name beats a tier, a tier beats another tag, and a tag beats no scope.</li>
    <li><strong>Ties are named, never picked</strong>: two definitions that apply equally with different values stop the plan and both are shown.</li>
    <li><strong>Missing values show before anything runs</strong>: See the plan names a variable that has no value in an environment.</li>
    <li><strong>No credentials</strong>: a value that looks like a credential is refused. Keep it in <Link href="/docs/secrets" className={a}>V19 Secrets</Link> and read it as <code>{"#{secret.name}"}</code>.</li>
   </ul>
   <p>A process holds up to 200 variables, each value up to 4,000 characters. Names the runner sets itself (those starting <code>V19_</code> or <code>GITHUB_</code>, and <code>PATH</code>, <code>HOME</code>, <code>SHELL</code>, <code>USER</code>, <code>PWD</code>) can&apos;t be used. Variables are part of the process version, so a release snapshots them, and a change that reaches a production environment waits for that environment&apos;s approval.</p>
   <h3 id="fill-config-files" className="scroll-mt-24 pt-2 text-base font-semibold text-zinc-100">Fill config files</h3>
   <p>The <strong>Fill config files</strong> step writes values into files in the repository before later steps use them. List up to 20 paths or patterns (<code>*</code> within a folder, <code>**</code> across folders) and pick a format:</p>
   <ul className="list-disc space-y-2 pl-5">
    <li><strong>Tokens</strong>: replaces <code>{"#{NAME}"}</code> in any text file, such as YAML, XML or .ini.</li>
    <li><strong>JSON</strong>: sets each value whose path names a variable, joined with two underscores (<code>Db.Host</code> is filled from <code>DB__HOST</code>). Numbers and true/false keep their type.</li>
    <li><strong>.env</strong>: sets <code>KEY=</code> lines.</li>
   </ul>
   <p>It is strict by default: the step fails and names the file or token it could not fill. It writes only what the step may see (its process variables, the environment&apos;s variables and the secrets the step names), and the log shows file names and counts, never values. It counts as two steps on the runner.</p>
  </DocSection>

  <DocSection id="checked" kicker="03" title="Checked when you save, not in the middle of a deploy">
   <p>V19 refuses a process that reads an output from a step that runs later or in parallel, an output the step never declares, or a step that doesn&apos;t exist. It warns when the step that sets a value doesn&apos;t run in an environment where it is read. Renaming a step rewrites every reference to it.</p>
  </DocSection>

  <DocSection id="approval" kicker="04" title="Changing the process for production needs approval">
   <p>Every save is a new version that can&apos;t change. V19 compares it with the version before for every environment and names what gets less safe: a manual intervention that no longer runs, a required step removed, a failure now ignored, a script that changed.</p>
   <p>A version that changes nothing in production applies at once. One that does goes to each affected production environment&apos;s own approvers, and freezes, change windows and change tickets apply as they do for a deploy.</p>
  </DocSection>

  <DocSection id="releases" kicker="05" title="Releases: a snapshot that can't change">
   <p>A release records the process version, the exact commit and a fingerprint of each environment&apos;s variables. Use a tag where you can: if a release names a branch and the branch has moved since, V19 refuses to deploy it and never ships a commit nobody released.</p>
   <p><strong>See the plan</strong> on any environment shows what will run there before it runs: the exact text the runner gets, the names of the secrets it reads (never their values), anything that would stop it, and whether the environment&apos;s variables still match the release.</p>
  </DocSection>

  <DocSection id="lifecycles" kicker="06" title="Lifecycles: promote on proof">
   <p>A lifecycle is the order a release moves through environments, in up to ten phases. A phase is done only when the release succeeded there, has been live for the soak time you set (up to 7 days) and, if you ask for it, <Link href="/docs/watch" className={a}>V19 Watch</Link> says it is healthy. &quot;Deployed there before&quot; is not proof. Anything V19 can&apos;t read is not known, and not known never opens the next phase.</p>
  </DocSection>

  <DocSection id="running" kicker="07" title="Running a release, and pauses for a person">
   <p>Deploying a release goes through the ordinary governed deploy, so approvals, freezes, change windows, the production guard and one-deploy-at-a-time all apply. The environment needs a <Link href="/docs/runners#deploys" className={a}>V19 Runner target</Link>.</p>
   <p>A manual intervention pauses the run. It shows first on the Releases tab and in the cockpit bell, and someone other than the person who started the deploy answers Continue or Stop with a note, unless the step allows the deployer. The part after a pause goes through every gate again, so a freeze that started in between still holds it.</p>
  </DocSection>

  <DocSection id="limits" kicker="08" title="Not in this version">
   <p>Manual interventions are answered in the cockpit, not yet in the desktop app. Variables scoped to a tenant, tenants, filling YAML or XML by structure (tokens work in those files today) and processes kept in Git are not built yet.</p>
  </DocSection>
  <DocFooterNav />
 </>;
}

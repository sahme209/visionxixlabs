import type { Metadata } from "next";
import { Callout, DocFeedback, DocFooterNav, DocHeader, DocSection, TrustGrid, DocFigure } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
  title: "AWS ECS rollback — V19 Documentation",
  description: "The verified rollback boundary in V19's tenant-owned AWS ECS deployment workflow.",
};

export default function RollbackPage() {
  return (
    <>
      <DocHeader
        kicker="Delivery · Recovery"
        title="Rollback is specific to the execution path."
        summary="The released automatic rollback applies to the AWS ECS workflow. V19 does not claim a universal rollback engine for every provider or resource type."
      />

      <Callout variant="safe" title="Verified ECS behavior">
        Before updating the service, the workflow captures the current task definition. If the new deployment does not reach ECS steady state, the workflow updates the service back to that captured definition and waits again.
      </Callout>

      <DocFigure src="/docs/desktop/deployments.webp" alt="The Deployments lifecycle in the V19 desktop app" caption="The lifecycle shows Verify and recovery as recorded steps; rollback availability comes from the saved release. Sample data." width={1600} height={1067} />
      <DocSection id="sequence" title="The recovery sequence" kicker="01">
        <ol className="list-inside list-decimal space-y-1.5 text-zinc-400">
          <li>Resolve and record the task definition currently serving the target.</li>
          <li>Register or select the requested task definition and update the ECS service.</li>
          <li>Use ECS&apos;s own steady-state waiter as the deployment health boundary.</li>
          <li>On stabilization failure, restore the captured task definition.</li>
          <li>Wait for the restored service and preserve the workflow result as evidence.</li>
        </ol>
      </DocSection>

      <DocSection id="limits" title="Limits" kicker="02">
        <p>This path restores the ECS task definition. It does not undo database migrations, external side effects, incompatible data changes, or changes made outside the workflow. Teams must keep application-level recovery steps in their own release procedure.</p>
      </DocSection>

      <DocSection id="rollback-last-good" title="Roll back to the last good version" kicker="03">
        <p>In the desktop deploy form, after you choose a repository, V19 shows the last good version for that environment: the most recent successful deployment of a different commit than the one now running, or the last success if the latest attempt failed. Choose <em>Prepare rollback to this version</em> to fill the form with its tag or branch. A rollback is an ordinary deployment, so policy, checks, rings, change window and approvals still apply.</p>
        <p>A tag always points to the same commit. A branch may have moved since, so check readiness first: the form confirms when readiness resolves the same commit, and warns when the branch has moved. If it has, use a tag for that commit instead.</p>
        <p>After a deployment, <em>Check release health</em> reads your connected tools. When the verdict is <strong>Unhealthy</strong> and a last good version is recorded, the panel offers <em>Prepare rollback</em> to that commit. It fills the deploy form the same way; nothing is dispatched until you check readiness and deploy, and every gate still applies.</p>
        <DocFigure src="/docs/walkthrough/sandbox-auto-rollback.webp" alt="The public sandbox after a failed health check rolled payments-api back automatically" caption="In the public sandbox (sample data, simplified rules), a failed health check puts the previous version back and the audit log says why." width={1600} height={1228} />
      </DocSection>

      <DocSection id="redeploy-exact" title="Redeploy an earlier deployment exactly" kicker="04">
        <p>When a branch has moved, preparing a rollback by branch would deploy a different commit. For targets that pin what they deploy (service targets and workflow targets), use <strong>Roll back to this</strong> on an earlier successful deployment of the same repository and environment, under Releases → Workflow execution evidence. After a failed deployment, the last successful one is offered too, because what runs may be half-changed and redeploying the last good release is the recovery. V19 redeploys exactly that deployment&apos;s commit and, when it had one, the same signed build-once digest. Nothing is rebuilt: an image target pins <code>repository@sha256:…</code> again, and a workflow target receives the old <code>commit</code> and <code>digest</code> inputs.</p>
        <p>The environment&apos;s approval rule still applies: production needs an approval for exactly the commit being restored, from someone other than the person rolling back. The deploy workflow must still exist at the head of the original branch or tag (for image targets it must still match the published template byte for byte), and V19 records which head commit runs it before dispatching. The run is checked against that commit, so if the branch moves in between, the run is recorded as a source mismatch, never a success. Change windows and freezes do not block this redeploy, because it returns to a release that already passed them.</p>
        <p>Restarts can&apos;t be redeployed this way, because a restart never recorded which bytes ran. Each redeploy is written to the audit log with the deployment it restores and the one it replaces, and sends the <code>deployment.rolled_back</code> webhook.</p>
      </DocSection>

      <DocSection id="wont-undo" title="What a rollback does not undo" kicker="05">
        <p>A rollback redeploys the earlier code. It does not put back a secret that was rotated or a flag that was switched on since, and database migrations that ran after it stay applied. Before you confirm a rollback, V19 lists exactly that, with names and versions only, never a value:</p>
        <ul className="list-inside list-disc space-y-1.5 text-zinc-400">
          <li>Each <strong>V19 secret</strong> the deployment read whose version has changed since (&quot;version 3 then, 5 now&quot;).</li>
          <li>Each <strong>V19 flag</strong> that serves something different now (&quot;off then, on for everyone now&quot;).</li>
          <li><strong>Database migrations</strong> that stay applied, and what the older code may meet (&quot;drops column email from users&quot;). V19 reads the migration files; it never runs them and never reads the database.</li>
        </ul>
        <p>Tick the secrets and flags you want put back. V19 files them as ordinary governed requests after the rollback starts, so production still needs another person and freezes still apply. Anything V19 has no record of is listed as not known, never as &quot;no change&quot;, and the note never says a rollback is safe.</p>
        <p>You see it in the desktop app (Deployments → Runs → Roll back to this, and the rollback step of a Home plan) and in the cockpit on every V19 Hosting rollback.</p>
        <DocFigure src="/docs/whats-new/2026-12-12/rollback-note.webp" alt="Desktop rollback confirm listing one rotated secret, one flag switched on since and one migration that stays applied" caption="The confirm lists what stays as it is now and offers to put secrets and flags back. Sample data." width={1600} height={1068} />
      </DocSection>

      <DocSection id="trust" title="Trust questions">
        <TrustGrid items={[
          { question: "Is rollback automatic?", answer: "For the released ECS workflow, yes—when the service fails to stabilize." },
          { question: "What is restored?", answer: "The task definition serving the ECS service before the update." },
          { question: "Does it reverse a database migration?", answer: "No. Application and data recovery remain separate responsibilities." },
          { question: "Where does recovery run?", answer: "Inside the same OIDC-authenticated tenant workflow." },
          { question: "Does approval guarantee success?", answer: "No. Approval authorizes the attempt; ECS validation determines the outcome." },
          { question: "Are other providers covered?", answer: "No universal Azure or GCP rollback path is released." },
        ]} />
      </DocSection>

      <DocFooterNav />
      <DocFeedback />
    </>
  );
}

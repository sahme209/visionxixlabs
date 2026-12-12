import type { Metadata } from "next";
import Link from "next/link";
import { Callout, CodeBlock, DocFigure, DocFooterNav, DocGlance, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Kubernetes: change review, rollout gates and live status — V19 Documentation",
 description: "V19 reads the Kubernetes manifests a release changes and says what it does in plain words, answers Argo CD, Argo Rollouts and Flagger before a rollout, and shows what is running against what was approved.",
 alternates: { canonical: "/docs/kubernetes" },
};

const M = "/docs/whats-new/2026-12-12";
const a = "underline underline-offset-2";

export default function KubernetesDocsPage() {
 return <>
  <DocHeader kicker="Configure delivery" title="Kubernetes: know what a rollout changes, decide it, then see what is running"
   summary="Three parts that work together. Before approval, V19 reads the manifests a release changes and names the risks. At rollout, Argo CD, Argo Rollouts and Flagger wait for V19's answer. Afterwards, a read-only agent shows what is running and whether it still matches what was approved." />
  <DocGlance items={[
   { label: "Where", text: "The review is on every approval. Live status is in Cockpit → Watch → Kubernetes." },
   { label: "Who", text: "Approvers read the review. Owners and admins set the rules with environment tags." },
   { label: "Never", text: "V19 never connects to your cluster, never reads Secrets and never calls a change safe." },
   { label: "Cost", text: "Included." },
  ]} />
  <Callout variant="info" title="How far this has been tested">These parts run in V19&apos;s automated tests, including a throwaway test cluster. They have not yet been seen in a customer&apos;s cluster.</Callout>
  <DocFigure src={`${M}/kubernetes-live.webp`} width={1600} height={1068} alt="Cockpit Watch, Kubernetes: cluster prod-eu-1 with one Degraded deployment, one object that differs from what V19 approved and one made by hand" caption="What is running, how healthy it is, and whether it matches what V19 approved. Sample data." />

  <DocSection id="review" kicker="01" title="Change review on every approval">
   <p>Before anyone approves a release, V19 compares the Kubernetes manifests at the live commit with the commit under review, object by object. The approver reads one sentence first, for example:</p>
   <Callout variant="info" title="Policy says stop">Changes 2 Kubernetes objects (1 added, 1 removed). Deletes PersistentVolumeClaim shop/orders-db and, with the default reclaim policy, the data on it. ClusterRoleBinding ci-admin gives ServiceAccount ci cluster-admin.</Callout>
   <p>There are 21 rules. Some say <strong>stop</strong> by default: deleting a volume claim, namespace or StatefulSet, giving cluster-admin, wildcard RBAC, privileged containers, host access, and images from a registry you haven&apos;t listed. Others ask for <strong>a look</strong>: scaling to zero, a lost probe or resource limit, a weakened disruption budget, an image without a pinned digest, a Service that becomes public, a new Ingress host, Secret values kept in the repository (key names only).</p>
   <p>The verdict is Policy says stop, Worth a look, Nothing new found, or Not checked. It is recorded with the decision and in the <Link href="/docs/releaseops#evidence-pack" className={a}>evidence pack</Link>. It sits in <strong>What this touches</strong> on the approval, in the desktop app and the cockpit.</p>
  </DocSection>

  <DocSection id="tune" kicker="02" title="Tune the rules per environment">
   <p>Add tags to an environment (desktop Settings → Environments):</p>
   <CodeBlock language="text">{`k8s-block:image-latest      this rule says stop here
k8s-warn:data-delete        this rule asks for a look here
k8s-off:image-not-pinned    this rule is not checked here
k8s-registry:registry.northwind.example   images must come from here`}</CodeBlock>
   <p>The approval lists every override, so the record shows the policy the change was judged against.</p>
  </DocSection>

  <DocSection id="gates" kicker="03" title="Rollout gates: Argo CD, Argo Rollouts and Flagger wait for V19">
   <p>A small Job or webhook in your cluster asks V19 before a rollout starts. The answer comes from the same rules as every deploy: approvers, two people, freezes, the production guard and one deploy at a time. A new revision is a new question, so one approval never covers the next rollout.</p>
   <p>Here the review is enforced: when it says stop, V19 refuses the rollout at once and nobody can approve it. The team fixes the change or changes the tags, which is itself in the audit log. Setup steps are in <Link href="/docs/agent-gateway#kubernetes" className={a}>Agent gateway → Rollouts in Kubernetes</Link>.</p>
  </DocSection>

  <DocSection id="live" kicker="04" title="Live status and drift">
   <p>The V19 Kubernetes agent runs in your cluster with read-only permissions and sends a report every 30 seconds over outbound HTTPS. V19 holds no kubeconfig and needs no inbound firewall rule. For each object you see:</p>
   <ul className="list-disc space-y-2 pl-5">
    <li><strong>Health</strong>: Healthy, Progressing, Degraded or Unknown, with warnings such as CrashLoopBackOff from the last hour.</li>
    <li><strong>Drift</strong>: Matches what V19 approved, Differs (with the fields), No approved manifest (made by hand or by another tool), Approved but not in the cluster, or Not checked.</li>
    <li><strong>Argo CD and Flux</strong>: whether the revision they run is one V19 let through.</li>
   </ul>
   <p>A cluster whose agent has been quiet for 3 minutes is shown as of its last report, never as current. Install steps are in <Link href="/docs/agent-gateway#kubernetes-agent" className={a}>Agent gateway → the V19 Kubernetes agent</Link>.</p>
  </DocSection>

  <DocSection id="limits" kicker="05" title="Limits, said plainly">
   <ul className="list-disc space-y-2 pl-5">
    <li>The review reads YAML only. It never applies, renders or dry-runs anything. Helm templates are &quot;Not checked&quot;, with a note to review the rendered output.</li>
    <li>At most 12 changed files of 200 KB each are read. Anything past that is Not checked, never harmless.</li>
    <li>It is not a security scan of the images themselves.</li>
    <li>The cluster name is your own label. V19 does not verify which cluster is asking.</li>
   </ul>
  </DocSection>
  <DocFooterNav />
 </>;
}

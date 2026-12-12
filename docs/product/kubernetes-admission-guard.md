# Kubernetes admission guard (gap 2)

The V19 gates stop rollouts that go through Argo CD, Argo Rollouts or Flagger. The admission guard covers changes
made around them (`kubectl set image`, a pipeline with cluster access, a hand-made Pod): in the namespaces you guard,
the Kubernetes API server asks the V19 Kubernetes agent before a workload starts a container image V19 never approved.

## How it works

- The agent chart (`deploy/kubernetes/v19-agent`) adds, when `admission.enabled=true`, a ValidatingWebhookConfiguration
  for Deployments, StatefulSets, DaemonSets, ReplicaSets, Jobs, CronJobs, Argo Rollouts and Pods in
  `admission.namespaces`, a Service, and a self-signed TLS pair made by Helm.
- With every report (`POST /api/v1/kubernetes/agent/report`, `admission: true`) V19 answers with a policy
  (`buildAdmissionPolicy` in `lib/kubeLive/admissionPolicy.ts`): per namespace, the images in the manifests at the commits
  V19 approved for the cluster (the same sources as live status and drift) plus the images already running there.
- The agent decides each request with `deploy/kubernetes/v19-agent/files/admission.mjs`, pure and import-free. V19's tests
  run that very file against V19's policy, so the cluster and V19 never decide by different rules.
- What the guard decided goes back with the next report and becomes audit entries
  `kubernetes_admission.denied|warned|unknown_denied|unknown_allowed`, naming the object, the user and the images.

## Rules

- Only CREATE and UPDATE. An update that brings no new image (scaling, labels, a restart) is allowed. Pods a controller
  owns are left to their controller, which was checked. Users in `admission.exemptUsers` are never checked.
- `mode: warn` lets an unapproved image in with a warning kubectl shows; `mode: enforce` refuses it with the reason.
- Images match by repository and tag (registry defaults spelled out), or by digest when the approved image names one.
  A moved tag is not detected; pin digests in manifests where that matters.
- Not known: no policy yet, a policy older than 15 minutes, or one built from an incomplete read. Allowed with a warning
  by default, refused with `whenUnknown: deny`. Never treated as approved.
- The webhook's `failurePolicy` is `Ignore`: if the agent is down, the cluster keeps working and nothing is checked.

## Honest limits

- Proven in a throwaway kind cluster in CI (`.github/workflows/kubernetes-live-acceptance.yml`), not a customer cluster.
- It checks images only, not the rest of the spec; the change review and policy checks cover that before approval.
- No migration.

# Kubernetes gates: Argo CD, Argo Rollouts and Flagger wait on V19

Kubernetes depth, round 2 (December 8, 2026). Round 1 is [Kubernetes change review](kubernetes-change-review.md).

## What it does

Kubernetes tools wait by asking. V19 answers from the same decision every other deploy gets:

| Tool | How it asks | What V19's answer does |
|---|---|---|
| Argo CD | PreSync hook Job (`deploy/kubernetes/v19-gate/argocd-presync-job.yaml`) posts to `/api/v1/gates/kubernetes` every 15 s | Job exits 0 on approved (sync goes on), 1 on refused (sync fails, nothing changes) |
| Argo Rollouts | Same Job as a `job` metric (`argo-rollouts-analysis.yaml`), in `prePromotionAnalysis` or an analysis step | Refused fails the analysis; Argo Rollouts keeps the stable version |
| Flagger | `confirm-rollout` (and optional `confirm-promotion` with `step: promotion`) webhook to `/api/v1/gates/flagger` (`flagger-canary-webhook.yaml`) | 200 approved, 423 waiting, 403 refused; Flagger moves on only on 200 |
| Anything that runs a Job (Helm hook, Flux, kubectl) | Same Job, `source: "job"` | Same as Argo CD |

Each question names one workload (`cluster/namespace/name`) at one revision (commit, image digest, chart version or
Flagger's checksum) and step. The first question opens one Agent gateway request (`agentName` = the source,
`actionKind: deploy`) for the V19 environment; every later question reads the answer from the same
`ExternalDeployGate` row (`provider: "kubernetes"`, `externalKey: <cluster>/<ns>/<name>@<revision>#<step>`). A new
revision is a new question: one approval never covers the next rollout, and a question without a revision is refused
(`revision_required`). Same rules as every deploy: approver groups and levels, two people, separation of duties,
freezes, the production guard (`production_guard_holds` waits), one deploy at a time (`lane_busy` waits), 24-hour
request expiry. The gate row lives 72 hours.

## The review is enforced here

When the question names a GitHub repository and commit, V19 reads the change before opening the request
(`reviewKubernetesChange` in `lib/reach/reachRead.ts`): the base is the commit V19 last let through for that workload,
else the last successful deploy of that repository in the environment. The review sentence goes into the request
summary. A `stop` verdict (a block-action finding under the environment's `k8s-block|k8s-warn|k8s-off:<rule>` tags)
refuses the rollout at once: the gate is stored reported/failed with `lastError: kubernetes_review_stop`, the request
is closed as rejected with a note naming the rules, and `kubernetes_gate.review_stopped` is audited. Nobody can approve
it; the team fixes the change or changes the tags (which is itself audited). Without a repository and commit, or when
GitHub can't be read, the summary says the change was not read and the request is decided as usual.

## Ending a hold

With one deploy at a time on, the approved rollout holds the environment until `/api/v1/gates/finished` is called with
`{"provider": "kubernetes", cluster, namespace, name, commit|revision}` (for example from a PostSync hook), or until the
environment's longest hold runs out.

## Honest limits

- Covered by automated tests (`lib/externalGates/__tests__/kubernetesGate*.test.ts`); and proven in a throwaway
  kind cluster in CI with real Argo CD and Flagger (not a customer cluster; Argo Rollouts not yet run). Never claim a
  customer cluster run.
- Flagger cannot send headers, so its key travels in the Canary's webhook `metadata.v19_api_key`: anyone who can read
  the Canary can read it. Use a key with only `governance:request`, templated from a Secret.
- The cluster name is the team's own label; V19 does not verify which cluster is asking.
- V19 decides whether the rollout may start. It does not watch the rollout's health yet (round 3: the V19 Kubernetes
  agent).

## Files

`lib/externalGates/kubernetesGate.ts` (pure), `lib/externalGates/kubernetesGateService.ts` (IO),
`app/api/v1/gates/kubernetes/route.ts`, `app/api/v1/gates/flagger/route.ts`, `deploy/kubernetes/v19-gate/`,
cockpit setup in `components/externalGates/ExternalDeployGates.tsx`, `/docs/agent-gateway#kubernetes`, demo step `11k`.
No migration.

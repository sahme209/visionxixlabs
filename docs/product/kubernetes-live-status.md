# Kubernetes live status and drift (round 3 of Kubernetes depth)

Built December 12, 2026. Plan: `kubernetes-depth-plan.md` round 3.

## What it does

The V19 Kubernetes agent runs inside a cluster with read-only permissions and sends V19 what is running every
30 seconds over outbound HTTPS. V19 never connects to the cluster, holds no kubeconfig and needs no inbound
firewall rule. Cockpit Watch → Kubernetes shows, per cluster and per object:

- **Health**: Healthy, Progressing, Degraded or Unknown, from the object's own status (replicas updated and
  available, a job that failed, a rollout past its progress deadline, Argo CD / Argo Rollouts / Flux readiness)
  and warning events from the last hour (CrashLoopBackOff, ImagePullBackOff, OOMKilled …).
- **Drift against what V19 approved**: the manifests at the commit V19 approved for the cluster, compared field by
  field for the fields the manifest sets. Matches, Differs (with the field paths), No approved manifest (made by
  hand, by another tool or from a repository V19 has not approved), Approved but not in the cluster, or Not checked.
- **Argo CD Applications and Flux Kustomizations/HelmReleases**: whether the revision they run is one a V19
  Kubernetes gate (round 2) let through, or "Runs a revision V19 did not approve".

## What "approved" means

Per repository, the newest commit a Kubernetes gate on that cluster let through (the gate's question names the
repository and commit). When no gate has answered, the last successful V19 deploy of each repository (up to 3) to
the environment the agent names. Manifests are read from GitHub at that commit (tree read, then up to 40 manifest
files), kept in memory for 10 minutes (1 minute after a failed read).

## Honesty rules

- Secrets are never read: the chart grants no permission on them and the report endpoint refuses the kind.
- Plain env values and ConfigMap values are replaced with SHA-256 fingerprints in the agent, and sealed again on
  the server, so V19 compares them without keeping them.
- Only a complete read of what V19 approved lets "no manifest" mean "No approved manifest". A Helm template without a CI render, a
  file that could not be fetched or parsed, a truncated tree or more than 40 files makes unmatched objects
  "Not checked", and no missing objects are listed.
- Values the cluster fills in (defaults) and extra entries in named lists (a sidecar an admission webhook adds) are
  not drift. Quantities compare by value (`500m` = `0.5`, `1Gi` = `1024Mi`).
- A cluster whose agent has been quiet for 3 minutes is shown as of its last report, never as current.
- Never say V19 manages the cluster or that an object is safe. Proven in a throwaway kind cluster in CI (not a
  customer cluster); never claim a customer cluster run until one is observed.

## Pieces

- Kernel `lib/kubeLive/kubeLiveKernel.ts` (pure): `parseAgentReport`, `objectHealth`, `declaredDifferences`,
  `objectDrift`, `revisionState`, `missingObjects`, `freshness`, `clusterSentence`. Labels in `kubeLiveLabels.ts`
  (import-free, used by the cockpit).
- Store `lib/kubeLive/kubeLiveStore.ts`: `saveAgentReport`, `readKubernetesLive`, `forgetCluster`.
  `readManifestsAt` in `lib/kubeReview/kubeReviewRead.ts`; `parseManifestObjects` in the review kernel.
- `POST /api/v1/kubernetes/agent/report` (scope `change:observe`, 8 MB, 1,500 objects),
  `GET|POST /api/control/kubernetes` (read: any member; `forget_cluster`: roles that may apply changes).
- Tables `KubeCluster` (created by the first report, unique per workspace and name) and `KubeLiveObject`
  (replaced on every report; `firstSeenAt` kept). Migration `20261212090000_kubernetes_live_status`.
- Helm chart `deploy/kubernetes/v19-agent/` (ClusterRole or per-namespace Roles, get/list only; `node:22-alpine`
  running `files/agent.mjs` from a ConfigMap; non-root, read-only root filesystem, no capabilities).
- Cockpit `components/cockpit/watch/KubernetesLive.tsx` on `/control/watch`. Docs `/docs/agent-gateway#kubernetes-agent`.
  Demo step `11k2`. Audit `kubernetes_agent.connected`, `kubernetes_agent.cluster_forgotten`.

## Not in this round (from the plan)

Events on demand (the agent sends the last hour's warnings with every report instead) and rendered manifests for
the round 1 review. Next: a real kind-cluster end-to-end test in CI for the round 2 gates and this agent, then
round 4 (admission guard) and round 5 (Kubernetes health signals into Watch and the production guard).

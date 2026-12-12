# Kubernetes change review

December 8, 2026. Round 1 of the plan in `docs/product/kubernetes-depth-plan.md`.

## What it does

Before anyone approves a release, V19 reads the Kubernetes manifests the release changes and says, object by
object, what the change does to the cluster and what a careful platform engineer would stop and look at. It sits
first in the code lane of Reach ("What this touches"), on every waiting deploy and merge approval in desktop
Deployments → Approvals and cockpit Governance → Approvals, and it is recorded with the decision (inside the
Reach digest) and in the release evidence pack.

An approver reads, for example:

> Changes 2 Kubernetes objects (1 added, 1 removed). The policy says stop: deletes PersistentVolumeClaim
> shop/orders-db and, with the default reclaim policy, the data on it; ClusterRoleBinding ci-admin gives
> ServiceAccount ci cluster-admin.

Harness, Octopus and Argo CD show manifests or a diff. None of them turns the diff into a plain-words risk read
on the approval itself.

## How it reads the change

1. GitHub's compare between the live commit and the commit under review lists the changed files.
2. YAML files that are not CI, compose, OpenAPI or test fixtures are candidates; Kubernetes folders (`k8s/`,
   `deploy/`, `manifests/`, `charts/`, `overlays/`, `clusters/`, ...) go first. At most 12 files, 200 KB each.
3. Each file is fetched at both commits (renames use the old path for the earlier side). Every document with
   `apiVersion`, `kind` and `metadata.name` is an object, keyed by kind, namespace and name.
4. Objects are added, removed or changed. Rules run on the after side and on the pair; anything that was already
   true before the change is not reported again.

"Live commit" is the V19 Hosting app's live commit, else the last pipeline deploy of that repository to the
environment that V19 recorded as successful.

## The rules

| Rule | Default | What it finds |
|---|---|---|
| `data-delete` | stop | Removes a PersistentVolumeClaim, PersistentVolume, Namespace, CustomResourceDefinition or StatefulSet |
| `object-removed` | look | Removes any other object |
| `scale-to-zero` | look | A workload goes to 0 replicas |
| `pdb-weakened` | look | A PodDisruptionBudget is removed or allows more pods down |
| `probe-removed` | look | A container loses a readiness, liveness or startup probe |
| `limits-removed` | look | A container loses its resource limits |
| `rbac-wildcard` | stop | A Role or ClusterRole grants `*` verbs, resources or API groups |
| `rbac-escalation` | stop | A role grants `escalate`, `bind` or `impersonate` |
| `cluster-admin` | stop | A binding gives someone `cluster-admin` |
| `privileged` | stop | A container runs privileged or allows privilege escalation |
| `host-access` | stop | hostNetwork, hostPID, hostIPC or a hostPath volume |
| `capabilities-added` | look | A container adds Linux capabilities |
| `runs-as-root` | look | `runAsUser: 0` or `runAsNonRoot: false` |
| `image-latest` | look | An image with no tag or `:latest` |
| `image-not-pinned` | look | An image by tag, not by digest |
| `image-registry` | stop | An image from a registry the environment does not list (only when `k8s-registry:` tags exist) |
| `exposed-service` | look | A Service becomes LoadBalancer or NodePort |
| `ingress-host` | look | An Ingress serves a new host |
| `secret-in-repo` | look | A Secret keeps values in the repository, or changes them (key names only) |
| `crd-changed` | look | A CustomResourceDefinition changes |
| `system-namespace` | look | An object in `kube-system`, `kube-public` or `kube-node-lease` |

Workloads covered: Deployment, StatefulSet, DaemonSet, ReplicaSet, Job, CronJob, Pod and Argo Rollouts `Rollout`.

## Tune it per environment (tags)

- `k8s-block:<rule>`: the rule says stop here.
- `k8s-warn:<rule>`: the rule asks for a look here.
- `k8s-off:<rule>`: the rule is not checked here.
- `k8s-registry:<host>`: images must come from these registries (add one tag per registry; Docker Hub is `docker.io`).

The close-up lists every override, so the approval records the policy it was judged against.

## Verdicts

- **Policy says stop**: at least one finding from a stop rule.
- **Worth a look**: findings from look rules only.
- **Nothing new found**: objects changed, no rule found anything new. Never "safe".
- **Not checked**: no Kubernetes file could be read.

On approvals, round 1 shows the verdict and records it; it does not refuse the deploy. Round 2 enforces it where
the cluster asks: a Kubernetes gate whose change review says stop is refused before anyone is asked (see
`kubernetes-gates.md`).

## Honest limits

- Reads YAML only. It never applies, renders or dry-runs anything itself.
- Helm templates (text with `{{`) are "not checked" unless CI sends the rendered chart (see below). Kustomize
  overlays are read file by file unless CI sends the built output.
- A file GitHub will not return, YAML with errors and files past the twelfth are "not checked", never harmless.
- Secret values never enter the report; only the names of keys that changed.
- The review is not a security scan of the images themselves.

## Files

- `lib/kubeReview/kubeReviewKernel.ts`: pure kernel (rules, tags, verdict, sentence)
- `lib/kubeReview/kubeReviewRead.ts`: GitHub fetch at both commits
- `lib/reach/reachRead.ts`, `lib/reach/reach.ts`: the `code:kube` node
- Tests: `lib/kubeReview/__tests__/kubeReviewKernel.test.ts`, `lib/reach/__tests__/reach.test.ts`, `lib/reach/__tests__/reachRead.test.ts`

No migration.

## Rendered Helm charts and Kustomize builds (December 12, 2026)

V19 never runs Helm or Kustomize. Your CI renders with its own tools and values and sends the result:
`deploy/kubernetes/v19-render/render.sh helm|kustomize <folder> [args]` posts to
`POST /api/v1/kubernetes/rendered` (scope `change:observe`, 2 MB, 2,000 objects, 20 folders) for the exact commit
(`github-action.yaml` is an example). Secret `data` and `stringData` values are sealed to SHA-256 before anything
is stored; text that still holds `{{` is refused (`manifests_still_templated`). Renders are kept 90 days.

When a change touches files under a rendered folder, the review reads one rendered file per folder in place of
those files, at both commits. With no render at the live commit, every object counts as new and the review says so.
A template outside every rendered folder stays "not checked". Kubernetes live status compares against the rendered
objects too. Code: `lib/kubeReview/kubeRender.ts` (pure), `kubeRenderStore.ts`. Migration
`20261212100000_kubernetes_rendered_manifests`. The render step was run against a real chart with real `helm` in a
throwaway kind cluster in CI (not a customer cluster).

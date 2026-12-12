# Kubernetes at big-vendor depth: audit, gaps and plan

December 8, 2026. Thread "Govern Kubernetes deploys at big-vendor depth".

## Position

Kubernetes is the runtime most regulated firms already standardised on, and it is not going away. What is changing is that fewer people touch it directly: platforms, GitOps controllers (Argo CD, Flux) and now AI agents change clusters for them. V19 does not compete with Kubernetes or with Argo CD. V19 governs every change that reaches a cluster, whoever or whatever makes it, and proves it afterwards.

## What V19 already does (audited in the code today)

| Area | What exists | Where |
|---|---|---|
| Rollout strategies | Rolling, blue/green, canary and a V19-driven canary (NGINX canary Ingress weights, Prometheus error counts each minute, V19 decides hold / next weight / promote / roll back) as generated GitHub Actions workflows. Cluster credentials stay in the customer's CI (`KUBE_CONFIG`). | `lib/releaseops/kubernetesRolloutTemplates.ts` |
| Native progressive delivery | Tag-driven canary and blue/green policy (steps, hold time, max error, error delta vs running version, p95, minimum requests, fail closed on no data), with pause / resume / promote / abort from cockpit and desktop, audited. | `lib/releaseops/progressiveRollout.ts`, `rolloutControls.ts` |
| Helm and Kustomize | Templates for `helm upgrade --install --atomic --wait` (auto rollback to the previous revision), Kustomize, Service + Ingress, and a GitOps image-tag commit. | `lib/releaseops/platformDeployTemplates.ts` |
| GitOps observation | Read-only Argo CD (one project) and Flux (Kustomizations in one namespace) clients; a pure kernel compares V19's recorded commit with what the controller applied: matches / behind / differs / unhealthy / suspended / unknown. | `lib/integrations/argocd`, `lib/integrations/flux`, `lib/releaseops/gitopsObservation.ts` |
| Policy checks | OPA/conftest (blocking) and KubeLinter (advisory) in the check library, run in CI. | `lib/releaseops/checkLibrary.ts` |
| Inventory | EKS, AKS, GKE extractors into the container orchestration model; Kubernetes version end-of-life page. | `lib/containers/*`, `app/dashboard/k8s-eol` |
| Around every deploy | Reach (blast radius), Undo check, Promotion diff, Live truth, Watch with auto-rollback, production guard, deploy calendar, change tickets, external deploy gates (Azure DevOps, GitLab, Harness, Octopus), Agent gateway for AI agents, evidence packs. | many |

Honest summary: V19 can already gate, run and roll back a Kubernetes deploy that goes through a pipeline, and can see what Argo CD or Flux applied. It cannot yet see inside the cluster, cannot see what a change will do to Kubernetes objects, and cannot stop a change that goes around it.

## What the big players offer (checked December 8, 2026)

- **Harness CD**: rolling, canary (now progressive percentage stages with gates), blue/green with scale-up on rollback, Helm, Kustomize, OpenShift, dry run, Istio routing; a managed Argo CD GitOps agent with application rollback, selective sync and split RBAC for sync vs restart vs delete pod; AI "Verify" continuous verification with per-metric sensitivity; OPA policies, including for AI agent deployments. Source: Harness Q2 2026 product update.
- **Octopus Deploy**: a Kubernetes agent installed in the cluster by Helm (outbound polling, no inbound access); Kubernetes Live Object Status (per-object health and sync, drift = Out of Sync, orphans, live vs applied manifest diff, events and logs on demand); Argo CD in Octopus via an in-cluster gateway: steps that update image tags or manifests in Git, plus sync state across instances. Policies "coming soon". Sources: octopus.com docs "Kubernetes Live Object Status", blog "Argo CD in Octopus".
- **Argo Rollouts**: canary and blue/green CRDs, traffic routers (NGINX, Istio, ALB, SMI, Gateway API plugin), AnalysisTemplates with Prometheus, Datadog, web and plugin metric providers, experiments.
- **Flux + Flagger**: GitOps reconcile, Flagger canary / A/B / blue-green with webhooks (`confirm-rollout`, `confirm-promotion`, `pre-rollout`, rollback) that can wait on an outside system.
- **Spinnaker**: multi-cluster pipelines, Kayenta automated canary analysis, managed delivery.
- **GitHub**: environments, deployment protection rules and Actions; nothing Kubernetes-aware.

## Gaps, ranked

Ranked by what a regulated buyer asks first, then by how much it lets V19 say "nobody else does this".

1. **No view of what a change does to Kubernetes objects before approval.** Harness and Octopus show manifests; nobody turns the rendered diff into a plain risk read for the approver.
2. **Changes that go through Argo CD, Flux or Argo Rollouts are observed, not governed.** V19 sees the result after the sync; it cannot hold a sync or a canary step until a person approves.
3. **No in-cluster presence.** Octopus and Harness both ship an outbound-only agent. Regulated firms will not expose the Kubernetes API to V19, so read-only clients that need a public API server do not fit them.
4. **No live object status or Kubernetes drift.** The drift kernel already knows `k8s_resource` and `helm_release`, but nothing feeds it from a cluster.
5. **Nothing stops a change that goes around V19.** A `kubectl apply` from a laptop or a hotfix commit reaches production untouched.
6. **Rollout health ignores Kubernetes itself.** CrashLoopBackOff, OOMKilled, restarts and unready replicas are not Watch signals.
7. **Image provenance is not checked at approval.** No check that every image in the change is pinned by digest and signed.
8. **No multi-cluster waves** that treat ten clusters as one release with rings.

## The plan: rounds, one PR each

Every round keeps the house rules: pure kernels with closed unions, one narrow I/O file, honest "not known" when V19 cannot read something, audited, never a claim that a change is "safe".

### Round 1: Kubernetes change review (gaps 1 and 7)
A pure kernel that takes the rendered manifests before and after (Helm template, Kustomize build or plain YAML, from CI or later from the agent) and returns object-level changes plus findings in plain words, each with a severity and the object it comes from:
- deletes of PersistentVolumeClaims, Namespaces, CustomResourceDefinitions and StatefulSets (data loss);
- replicas to zero, PodDisruptionBudget removed or loosened, probes removed, resource limits removed;
- new or widened RBAC (wildcard verbs or resources, cluster-admin bindings, `escalate`/`bind`/`impersonate`);
- privileged containers, host network / PID / IPC, hostPath mounts, added capabilities, running as root, writable root filesystem;
- images not pinned by digest, `:latest`, registry not on the workspace list;
- Service type changed to LoadBalancer or NodePort, Ingress host added;
- Secret data changed (names only, never values).
A built-in policy pack (Kyverno-style rules with ids) the workspace can set to block, warn or off. Wired into Reach as a "Kubernetes" lane and into the release evidence. Wow: the approver reads "this change deletes the `orders-db` PersistentVolumeClaim and gives the `ci` ServiceAccount cluster-admin" before pressing Approve.

### Round 2: V19 as a gate inside the cluster's own controllers (gap 2)
No cluster credentials, no inbound access: the cluster calls V19.
- Argo CD: a PreSync hook Job (generated YAML) that asks V19 for a decision on the Application, revision and environment, and fails the sync unless approved.
- Argo Rollouts: V19 as a `web` analysis provider, so each canary step asks V19 (Watch, production guard, manual pause) whether to continue.
- Flagger: V19 answers `confirm-rollout` and `confirm-promotion` webhooks.
Reuses the external deploy gate model (waiting gate, short-lived callback, `production_guard_holds`), so the production guard, change tickets and calendar apply to GitOps too. Wow: "Argo CD will not sync production until V19 says yes, and V19 never had a kubeconfig."

Built December 8 (`kubernetes-gates.md`). One change from the plan: Argo Rollouts uses the same gate Job as a `job` metric instead of the `web` provider, because a web metric that answers "still waiting" counts as inconclusive and pauses the rollout after its limit; the Job waits cleanly. The round also enforces round 1: a stop verdict refuses the rollout before anyone is asked.

### Round 3: V19 Kubernetes agent, outbound only (gaps 3 and 4)
A small agent installed by Helm with a read-only ClusterRole (or namespaced Roles), polling V19 like the V19 Runner. It reports live object status (health and sync per object, Octopus-style), feeds the drift kernel (live vs what V19 approved), events on demand and rendered manifests for round 1. Wow: live status and drift for every object V19 approved, plus anything changed by hand, with no inbound firewall rule.

Built December 12 (`kubernetes-live-status.md`). Changes from the plan: the agent sends the last hour's warning events with every report instead of fetching events on demand, and rendered manifests for round 1 wait for a later round. "What V19 approved" is the newest commit a gate let through per repository, else the environment's last V19 deploy.

### Round 4: admission guard (gap 5)
Optional in the agent: a ValidatingAdmissionWebhook on namespaces the workspace marks guarded. A change whose object does not match what V19 approved is refused (or, in audit mode, allowed and recorded as "went out without V19"). Break-glass keeps the audited emergency bypass. Wow: "even `kubectl apply` from a laptop cannot change production without a V19 approval, and every attempt is in the audit log."

### Round 5: Kubernetes rollout health (gap 6)
Agent reports CrashLoopBackOff, OOMKilled, restart bursts, unready replicas and failed probes during and after a rollout as Watch signals; the production guard and auto-rollback use them.

### Round 6: image provenance at approval (gap 7, deeper)
Verify Sigstore signatures and SLSA provenance for each image digest in the change (keyless identity rules per workspace); unsigned or unknown-identity images become round 1 findings.

### Round 7: fleet waves (gap 8)
One release across many clusters with rings (canary cluster, then region by region), each wave gated by rounds 2, 5 and the guard; one evidence record per wave.

## Never say

- That V19 makes a Kubernetes change safe, or that a review found everything.
- That V19 manages or replaces Argo CD, Flux or the cluster.
- That a feature works against a real cluster before one is observed (until then: "tested against recorded manifests").

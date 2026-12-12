/**
 * Kubernetes change review: the rule pack, report types and verdict labels. Kept free of the YAML parser so
 * Reach (which the desktop app also compiles) can import them without pulling the root-only `yaml` package.
 * The review itself lives in kubeReviewKernel.ts. Pure: no I/O.
 */

export type KubeSeverity = "critical" | "high" | "medium" | "low";
export type KubeAction = "block" | "warn" | "off";
export type KubeChange = "added" | "removed" | "changed";
export type KubeVerdict = "stop" | "look" | "routine" | "not_checked";

export const KUBE_RULES = {
  "data-delete": { severity: "critical", action: "block", label: "Deletes stored data", fix: "Keep the object out of this release, or remove it in its own change after a backup, with the data owner approving." },
  "object-removed": { severity: "medium", action: "warn", label: "Removes an object", fix: "Check nothing still sends traffic to it or depends on it." },
  "scale-to-zero": { severity: "high", action: "warn", label: "Scales to zero", fix: "If the service should stop, say so in the change reason; otherwise keep at least one replica." },
  "pdb-weakened": { severity: "high", action: "warn", label: "Weakens a disruption budget", fix: "Keep the PodDisruptionBudget so node drains and upgrades cannot take every replica down at once." },
  "probe-removed": { severity: "medium", action: "warn", label: "Removes a health probe", fix: "Keep a readiness probe so traffic only reaches pods that are ready, and a rollout can tell when it failed." },
  "limits-removed": { severity: "medium", action: "warn", label: "Removes resource limits", fix: "Keep CPU and memory limits so one container cannot starve the others on its node." },
  "rbac-wildcard": { severity: "critical", action: "block", label: "Grants every permission", fix: "List the exact verbs and resources the workload needs instead of *." },
  "rbac-escalation": { severity: "critical", action: "block", label: "Grants a way to escalate", fix: "escalate, bind and impersonate let a holder give itself more power; grant them only to cluster operators." },
  "cluster-admin": { severity: "critical", action: "block", label: "Binds cluster-admin", fix: "Bind a narrow Role in one namespace instead of cluster-admin." },
  "privileged": { severity: "critical", action: "block", label: "Runs privileged", fix: "Remove privileged and allowPrivilegeEscalation; a privileged container controls its node." },
  "host-access": { severity: "high", action: "block", label: "Reaches into the node", fix: "Avoid hostNetwork, hostPID, hostIPC and hostPath; use a volume or a Service instead." },
  "capabilities-added": { severity: "high", action: "warn", label: "Adds Linux capabilities", fix: "Drop ALL capabilities and add back only the one the program needs, with the reason." },
  "runs-as-root": { severity: "medium", action: "warn", label: "Runs as root", fix: "Set runAsNonRoot: true and a non-zero runAsUser." },
  "image-latest": { severity: "high", action: "warn", label: "Image has no fixed version", fix: "Use a version tag, or better a digest (@sha256:…), so the same release always runs the same bytes." },
  "image-not-pinned": { severity: "medium", action: "warn", label: "Image not pinned by digest", fix: "Reference the image by digest (@sha256:…) so a re-pushed tag cannot change what runs." },
  "image-registry": { severity: "high", action: "block", label: "Image from an unlisted registry", fix: "Pull from a registry listed on the environment (k8s-registry: tags), or add the registry there." },
  "exposed-service": { severity: "high", action: "warn", label: "Opens a service outside the cluster", fix: "Check this service should be reachable from outside, and that its port is protected." },
  "ingress-host": { severity: "medium", action: "warn", label: "Adds a public address", fix: "Check DNS, TLS and who may reach the new host." },
  "secret-in-repo": { severity: "high", action: "warn", label: "Secret values in the repository", fix: "Keep secret values out of Git: use V19 Secrets, an external secrets operator or a sealed secret." },
  "crd-changed": { severity: "high", action: "warn", label: "Changes a custom resource type", fix: "A CRD change applies to every object of that type in the cluster; roll it out on its own, first." },
  "system-namespace": { severity: "high", action: "warn", label: "Changes a system namespace", fix: "Changes to kube-system and other system namespaces affect the whole cluster; ask the platform team." },
} as const satisfies Record<string, { severity: KubeSeverity; action: Exclude<KubeAction, "off">; label: string; fix: string }>;
export type KubeRule = keyof typeof KUBE_RULES;
export const KUBE_RULE_IDS = Object.keys(KUBE_RULES) as KubeRule[];

export interface KubeObjectRef { kind: string; namespace: string | null; name: string }
export interface KubeObjectChange extends KubeObjectRef { change: KubeChange; file: string }

export interface KubeFinding {
  rule: KubeRule;
  severity: KubeSeverity;
  action: Exclude<KubeAction, "off">;
  object: KubeObjectRef;
  file: string;
  /** Plain words: what this change does. */
  why: string;
  fix: string;
}

export interface KubeFile {
  path: string;
  state: "read" | "not_checked";
  note: string | null;
  objects: number;
}

export interface KubeReviewReport {
  verdict: KubeVerdict;
  files: KubeFile[];
  objects: KubeObjectChange[];
  /** Most serious first; only what the change introduces. */
  findings: KubeFinding[];
  counts: { added: number; removed: number; changed: number; block: number; warn: number };
  /** Rules switched off or changed by environment tags, for the record. */
  policy: { off: KubeRule[]; changed: Array<{ rule: KubeRule; action: Exclude<KubeAction, "off"> }>; registries: string[] };
  sentence: string;
}

export interface KubeInputFile {
  path: string;
  /** Text at the live commit; null when the file did not exist there. */
  before: string | null;
  /** Text at the commit under review; null when the change removes the file. */
  after: string | null;
  /** Shown beside a file that was read (for example: "Rendered by helm in CI"). */
  note?: string;
  /** Why the text could not be fetched; the file is then "not checked". */
  unreadable?: string | null;
}

export const KUBE_VERDICT_LABEL: Record<KubeVerdict, string> = {
  stop: "Kubernetes: policy says stop",
  look: "Kubernetes: worth a look",
  routine: "Kubernetes: nothing new found",
  not_checked: "Kubernetes: not checked",
};

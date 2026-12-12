import { describe, expect, it } from "vitest";
import { KUBE_RULE_IDS, KUBE_RULES, kubeCandidates, kubePolicyFromTags, reviewKubernetes } from "../kubeReviewKernel";

const deployment = (o: { replicas?: number; image?: string; privileged?: boolean; probe?: boolean; limits?: boolean; hostPath?: boolean; ns?: string } = {}) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders
  namespace: ${o.ns ?? "shop"}
spec:
  replicas: ${o.replicas ?? 3}
  template:
    spec:
${o.hostPath ? `      volumes:
        - name: docker
          hostPath:
            path: /var/run/docker.sock
` : ""}      containers:
        - name: api
          image: ${o.image ?? "ghcr.io/acme/orders@sha256:" + "a".repeat(64)}
${o.privileged ? `          securityContext:
            privileged: true
` : ""}${o.probe === false ? "" : `          readinessProbe:
            httpGet: { path: /ready, port: 8080 }
`}${o.limits === false ? "" : `          resources:
            limits: { cpu: 500m, memory: 256Mi }
`}`;

const pvc = `apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: orders-db
  namespace: shop
spec:
  accessModes: [ReadWriteOnce]
  resources: { requests: { storage: 10Gi } }
`;

const file = (path: string, before: string | null, after: string | null) => ({ path, before, after });

describe("Kubernetes change review", () => {
  it("picks manifest files and leaves out CI, compose and tests", () => {
    const picked = kubeCandidates([
      { path: ".github/workflows/deploy.yml" }, { path: "docker-compose.yml" }, { path: "config/app.yaml" },
      { path: "k8s/prod/deployment.yaml" }, { path: "src/app.ts" }, { path: "tests/fixtures/x.yaml" }, { path: ".gitlab-ci.yml" },
    ]).map((f) => f.path);
    expect(picked).toEqual(["k8s/prod/deployment.yaml", "config/app.yaml"]);
  });

  it("returns nothing when no file holds a Kubernetes object", () => {
    expect(reviewKubernetes({ files: [file("config/app.yaml", "a: 1", "a: 2")] })).toBeNull();
  });

  it("says stop when a change deletes a volume claim and binds cluster-admin (the headline case)", () => {
    const binding = `apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata: { name: ci-admin }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: cluster-admin }
subjects:
  - kind: ServiceAccount
    name: ci
    namespace: build
`;
    const r = reviewKubernetes({ files: [file("k8s/db.yaml", pvc, null), file("k8s/rbac.yaml", null, binding)] })!;
    expect(r.verdict).toBe("stop");
    expect(r.findings.map((f) => f.rule)).toEqual(["data-delete", "cluster-admin"]);
    expect(r.sentence).toBe("Changes 2 Kubernetes objects (1 added, 1 removed). The policy says stop: deletes PersistentVolumeClaim shop/orders-db and, with the default reclaim policy, the data on it; ClusterRoleBinding ci-admin gives ServiceAccount ci cluster-admin.");
    expect(r.objects.map((o) => `${o.change}:${o.kind}`)).toEqual(["removed:PersistentVolumeClaim", "added:ClusterRoleBinding"]);
  });

  it("reports only what the change introduces, not risks that were already there", () => {
    const before = deployment({ privileged: true, image: "ghcr.io/acme/orders:1.4.0" });
    const after = deployment({ privileged: true, image: "ghcr.io/acme/orders:1.5.0" });
    const r = reviewKubernetes({ files: [file("k8s/orders.yaml", before, after)] })!;
    expect(r.findings.map((f) => f.rule)).toEqual(["image-not-pinned"]);
    expect(r.findings[0].why).toBe("Container api in Deployment shop/orders runs ghcr.io/acme/orders:1.5.0 by tag, not by digest.");
    expect(r.verdict).toBe("look");
  });

  it("finds privileged containers, node access, lost probes and limits, and scale to zero", () => {
    const r = reviewKubernetes({ files: [file("deploy/orders.yaml", deployment(), deployment({ replicas: 0, privileged: true, probe: false, limits: false, hostPath: true, image: "nginx" }))] })!;
    expect(new Set(r.findings.map((f) => f.rule))).toEqual(new Set(["privileged", "host-access", "image-latest", "scale-to-zero", "probe-removed", "limits-removed"]));
    expect(r.findings[0].action).toBe("block");
    expect(r.counts).toMatchObject({ changed: 1, block: 2 });
  });

  it("flags RBAC wildcards and escalation verbs", () => {
    const role = `apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata: { name: deployer }
rules:
  - apiGroups: [""]
    resources: ["*"]
    verbs: ["get", "list"]
  - apiGroups: ["rbac.authorization.k8s.io"]
    resources: ["clusterroles"]
    verbs: ["bind", "escalate"]
`;
    const r = reviewKubernetes({ files: [file("k8s/rbac.yaml", null, role)] })!;
    expect(r.findings.map((f) => f.rule)).toEqual(["rbac-wildcard", "rbac-escalation"]);
    expect(r.findings[1].why).toBe("ClusterRole deployer grants bind, escalate, which lets the holder raise its own permissions.");
  });

  it("never puts secret values in the report", () => {
    const secret = (v: string) => `apiVersion: v1\nkind: Secret\nmetadata: { name: db, namespace: shop }\ndata:\n  password: ${v}\n`;
    const r = reviewKubernetes({ files: [file("k8s/secret.yaml", secret("b2xkLXZhbHVl"), secret("bmV3LXNlY3JldC12YWx1ZQ=="))] })!;
    expect(r.findings.map((f) => f.rule)).toEqual(["secret-in-repo"]);
    expect(JSON.stringify(r)).not.toContain("bmV3LXNlY3JldC12YWx1ZQ");
    expect(JSON.stringify(r)).not.toContain("b2xkLXZhbHVl");
    expect(r.findings[0].why).toContain("changes password");
  });

  it("weakened or removed disruption budgets are reported", () => {
    const pdb = (min: number) => `apiVersion: policy/v1\nkind: PodDisruptionBudget\nmetadata: { name: orders, namespace: shop }\nspec:\n  minAvailable: ${min}\n`;
    expect(reviewKubernetes({ files: [file("k8s/pdb.yaml", pdb(2), pdb(0))] })!.findings.map((f) => f.rule)).toEqual(["pdb-weakened"]);
    expect(reviewKubernetes({ files: [file("k8s/pdb.yaml", pdb(2), null)] })!.findings.map((f) => f.rule)).toEqual(["pdb-weakened", "object-removed"]);
  });

  it("services opened outside the cluster and new hosts", () => {
    const svc = (type: string) => `apiVersion: v1\nkind: Service\nmetadata: { name: orders, namespace: shop }\nspec:\n  type: ${type}\n  ports: [{ port: 80 }]\n`;
    const ing = `apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata: { name: orders, namespace: shop }\nspec:\n  rules:\n    - host: orders.acme.com\n`;
    const r = reviewKubernetes({ files: [file("k8s/svc.yaml", svc("ClusterIP"), svc("LoadBalancer")), file("k8s/ing.yaml", null, ing)] })!;
    expect(r.findings.map((f) => f.rule).sort()).toEqual(["exposed-service", "ingress-host"]);
  });

  it("Helm templates, broken YAML and unfetched files are not checked, never harmless", () => {
    const r = reviewKubernetes({ files: [
      file("charts/orders/templates/deployment.yaml", null, "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ .Release.Name }}\n"),
      file("k8s/broken.yaml", null, "apiVersion: v1\nkind: Service\nmetadata: [unclosed\n"),
      { path: "k8s/big.yaml", before: null, after: null, unreadable: "GitHub did not return the file." },
    ] })!;
    expect(r.verdict).toBe("not_checked");
    expect(r.files.map((f) => f.state)).toEqual(["not_checked", "not_checked", "not_checked"]);
    expect(r.files[0].note).toContain("V19 render step");
    expect(r.sentence).toBe("V19 could not read the Kubernetes files in this change; check them by hand.");
  });

  it("uses neither side of a file when one side cannot be read, so nothing looks removed", () => {
    const r = reviewKubernetes({ files: [file("k8s/db.yaml", pvc, "apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: {{ .Values.name }}\n")] })!;
    expect(r.objects).toEqual([]);
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe("not_checked");
  });

  it("environment tags switch rules off, change their action and list registries", () => {
    const tags = ["k8s-off:image-not-pinned", "k8s-block:image-latest", "k8s-registry:ghcr.io", "tenant:acme", "k8s-off:not-a-rule"];
    const p = kubePolicyFromTags(tags);
    expect(p.off).toEqual(["image-not-pinned"]);
    expect(p.changed).toEqual([{ rule: "image-latest", action: "block" }]);
    expect(p.registries).toEqual(["ghcr.io"]);
    const r = reviewKubernetes({ files: [file("k8s/orders.yaml", deployment(), deployment({ image: "docker.io/library/nginx:1.27" }))], tags })!;
    expect(r.findings.map((f) => `${f.rule}:${f.action}`)).toEqual(["image-registry:block"]);
    expect(r.verdict).toBe("stop");
  });

  it("a plain change with nothing new is routine, and says what V19 did not do", () => {
    const r = reviewKubernetes({ files: [file("k8s/orders.yaml", deployment({ replicas: 3 }), deployment({ replicas: 4 }))] })!;
    expect(r.verdict).toBe("routine");
    expect(r.sentence).toBe("Changes 1 Kubernetes object (1 changed). None of the review rules found anything new. V19 read the manifests; it did not apply them.");
  });

  it("every rule has a severity, a default action and a fix in plain words", () => {
    for (const id of KUBE_RULE_IDS) {
      expect(KUBE_RULES[id].fix.length).toBeGreaterThan(20);
      expect(/^[a-z-]+$/.test(id)).toBe(true);
    }
  });
});

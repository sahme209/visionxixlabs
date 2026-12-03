import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { platformDeployWorkflow, PLATFORM_TARGETS, type PlatformTemplateInput } from "../platformDeployTemplates";

const valid: Record<string, PlatformTemplateInput> = {
  helm: { target: "helm", name: "api", namespace: "shop", path: "charts/api" },
  kustomize: { target: "kustomize", name: "api", namespace: "shop", path: "deploy/overlays/prod", imageName: "ghcr.io/acme/api" },
  azure_web_app: { target: "azure_web_app", name: "shop-web", resourceGroup: "rg-shop" },
  azure_container_apps: { target: "azure_container_apps", name: "shop-api", resourceGroup: "rg-shop", canaryPercent: 20 },
  aws_asg: { target: "aws_asg", name: "web-asg", region: "us-east-1" },
  aws_sam: { target: "aws_sam", name: "orders", region: "us-east-1", path: "services/orders" },
  gcp_functions: { target: "gcp_functions", name: "resize", region: "europe-west1", runtime: "nodejs22", path: "functions/resize" },
  gcp_mig: { target: "gcp_mig", name: "web-mig", region: "europe-west1" },
  ssh_vm: { target: "ssh_vm", host: "app1.acme.com", user: "deploy", appDir: "/srv/app", service: "app.service", port: 3000, path: "dist" },
};

describe("platform deploy workflow templates", () => {
  it.each(PLATFORM_TARGETS.map((t) => t.id))("generates valid, credential-free YAML for %s", (target) => {
    const r = platformDeployWorkflow(valid[target]);
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    const doc = parse(r.yaml);
    expect("workflow_dispatch" in doc.on).toBe(true);
    expect(doc.concurrency["cancel-in-progress"]).toBe(false);
    expect(doc.permissions.contents).toBe("read");
    for (const uses of r.yaml.match(/uses: \S+/g) ?? []) expect(uses).toMatch(/@[0-9a-f]{40}$/);
    const secrets = r.yaml.match(/secrets\.[A-Z_]+/g) ?? [];
    expect(secrets.every((s) => ["secrets.KUBE_CONFIG", "secrets.SSH_PRIVATE_KEY", "secrets.SSH_KNOWN_HOSTS"].includes(s))).toBe(true);
    if (["helm", "kustomize", "ssh_vm"].includes(target)) expect(doc.permissions["id-token"]).toBeUndefined();
    else expect(doc.permissions["id-token"]).toBe("write");
    if (doc.on.workflow_dispatch.inputs.artifact) expect(r.yaml).toContain('[[ "$ARTIFACT" =~');
  });

  it("encodes each target's automatic rollback", () => {
    const y = (t: string) => { const r = platformDeployWorkflow(valid[t]); return r.ok ? r.yaml : ""; };
    expect(y("helm")).toMatch(/--atomic --wait/);
    expect(y("kustomize")).toMatch(/kustomize edit set image[\s\S]*rollout undo/);
    expect(y("azure_web_app")).toMatch(/--slot staging[\s\S]*slot swap/);
    expect(y("azure_container_apps")).toMatch(/=80" "\$NEW=20"[\s\S]*PREVIOUS=100/);
    expect(y("aws_asg")).toMatch(/"AutoRollback":true/);
    expect(y("aws_sam")).toMatch(/sam deploy[\s\S]*ROLLBACK/);
    expect(y("gcp_functions")).toMatch(/--gen2[\s\S]*--to-revisions "\$PREVIOUS=100"/);
    expect(y("gcp_mig")).toMatch(/--max-unavailable 0[\s\S]*wait-until[\s\S]*template=\$PREVIOUS/);
    expect(y("ssh_vm")).toMatch(/StrictHostKeyChecking=yes[\s\S]*switching back/);
    expect(y("ssh_vm")).toContain("http://127.0.0.1:3000/health");
  });

  it("refuses unsafe or missing inputs", () => {
    expect(platformDeployWorkflow({ ...valid.helm, name: "API" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.helm, path: "../secrets" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.helm, valuesKey: "image;rm" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.kustomize, imageName: "$(evil)" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.azure_web_app, resourceGroup: undefined }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.aws_asg, region: "${{ x }}" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.gcp_functions, runtime: "node js" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.ssh_vm, host: "a;b" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.ssh_vm, appDir: "/srv/../etc" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.ssh_vm, service: "x y" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.ssh_vm, healthPath: "health" }).ok).toBe(false);
    expect(platformDeployWorkflow({ target: "nope" as never }).ok).toBe(false);
  });
});

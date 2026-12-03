import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { platformDeployWorkflow, PLATFORM_TARGETS, type PlatformTemplateInput } from "../platformDeployTemplates";

const valid: Record<string, PlatformTemplateInput> = {
  helm: { target: "helm", name: "api", namespace: "shop", path: "charts/api" },
  kustomize: { target: "kustomize", name: "api", namespace: "shop", path: "deploy/overlays/prod", imageName: "ghcr.io/acme/api" },
  azure_web_app: { target: "azure_web_app", name: "shop-web", resourceGroup: "rg-shop" },
  azure_container_apps: { target: "azure_container_apps", name: "shop-api", resourceGroup: "rg-shop", canaryPercent: 20 },
  aws_asg: { target: "aws_asg", name: "web-asg", region: "us-east-1" },
  aws_sam: { target: "aws_sam", name: "orders", region: "us-east-1", path: "services/orders" },
  aws_cloudformation: { target: "aws_cloudformation", name: "orders-stack", region: "us-east-1", path: "infra/stack.yaml" },
  aws_s3: { target: "aws_s3", name: "www.acme-site.com", region: "us-east-1", path: "dist" },
  terraform: { target: "terraform", name: "network", path: "infra/network", cloud: "aws", region: "us-east-1", runtime: "1.9.8" },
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
    const secrets = r.yaml.match(/secrets\.[A-Z0-9_]+/g) ?? [];
    expect(secrets.every((s) => ["secrets.KUBE_CONFIG", "secrets.SSH_PRIVATE_KEY", "secrets.SSH_KNOWN_HOSTS", "secrets.V19_OUTPUTS_KEY"].includes(s))).toBe(true);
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
    expect(y("aws_cloudformation")).toMatch(/cloudformation deploy[\s\S]*--tags "v19-commit=\$DEPLOY_COMMIT"[\s\S]*ROLLBACK/);
    expect(y("aws_s3")).toMatch(/s3 sync "\$BUILD\/" "s3:\/\/\$NAME\/"[\s\S]*--delete[\s\S]*\.v19\/release\.json/);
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
    expect(platformDeployWorkflow({ ...valid.aws_cloudformation, path: "infra" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.aws_cloudformation, path: "../stack.yaml" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.aws_cloudformation, name: "orders_stack" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.aws_s3, name: "Acme" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.aws_s3, name: "a..b" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.terraform, runtime: "latest" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.terraform, runtime: "1.9.8; curl evil" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.terraform, cloud: "oracle" as never }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.terraform, region: undefined }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.terraform, path: "../infra" }).ok).toBe(false);
    expect(platformDeployWorkflow({ target: "nope" as never }).ok).toBe(false);
  });

  it("runs the CloudFormation deploy with per-environment parameters and reports the stack outputs to V19", () => {
    const r = platformDeployWorkflow(valid.aws_cloudformation);
    if (!r.ok) throw new Error(r.error);
    const steps = parse(r.yaml).jobs.deploy.steps as Array<{ name: string; run?: string }>;
    const step = (n: string) => steps.find((s) => s.name.startsWith(n))!.run!;
    const dir = mkdtempSync(join(tmpdir(), "v19-cfn-"));
    try {
      mkdirSync(join(dir, "bin")); mkdirSync(join(dir, "repo", "infra"), { recursive: true });
      writeFileSync(join(dir, "repo", "infra", "stack.yaml"), "Resources: {}\n");
      writeFileSync(join(dir, "repo", "infra", "stack.prod.json"), JSON.stringify({ InstanceType: "t3.small", Replicas: 3 }));
      // Fake aws and curl record their arguments; describe-stacks answers like the real CLI.
      writeFileSync(join(dir, "bin", "aws"), `#!/bin/bash
echo "$*" >> "${dir}/aws.log"
case "$*" in
  *"StackStatus"*) echo UPDATE_COMPLETE;;
  *"Stacks[0].Outputs' --output json"*|*"Outputs --output json"*) echo '[{"OutputKey":"DbHost","OutputValue":"db.internal"},{"OutputKey":"QueueUrl","OutputValue":"https://sqs/q"}]';;
  *) true;;
esac
`, { mode: 0o755 });
      writeFileSync(join(dir, "bin", "curl"), `#!/bin/bash\necho "$*" >> "${dir}/curl.log"\nfor a in "$@"; do case "$a" in @*) cat "\${a#@}" >> "${dir}/body.json";; esac; done\n`, { mode: 0o755 });
      const env = { PATH: `${join(dir, "bin")}:${process.env.PATH}`, NAME: "orders-stack", TEMPLATE: "infra/stack.yaml", REGION: "us-east-1", DEPLOY_COMMIT: "b".repeat(40), DEPLOY_ENVIRONMENT: "prod", GITHUB_STEP_SUMMARY: join(dir, "summary"), RUNNER_TEMP: dir } as unknown as NodeJS.ProcessEnv;
      execFileSync("bash", ["-e", "-c", step("Deploy the stack")], { cwd: join(dir, "repo"), env, stdio: "ignore" });
      const deploy = readFileSync(join(dir, "aws.log"), "utf8").split("\n").find((l) => l.startsWith("cloudformation deploy"))!;
      expect(deploy).toContain(`--tags v19-commit=${"b".repeat(40)}`);
      expect(deploy).toContain("--parameter-overrides InstanceType=t3.small Replicas=3");
      // Without V19's deployment id or the key, outputs are skipped, not failed.
      execFileSync("bash", ["-e", "-c", step("Report the stack outputs")], { env: { ...env, EXECUTION: "", V19_OUTPUTS_KEY: "k" }, stdio: "ignore" });
      expect(existsSync(join(dir, "curl.log"))).toBe(false);
      expect(() => execFileSync("bash", ["-e", "-c", step("Report the stack outputs")], { env: { ...env, EXECUTION: "$(id)", V19_OUTPUTS_KEY: "k" }, stdio: "ignore" })).toThrow();
      execFileSync("bash", ["-e", "-c", step("Report the stack outputs")], { env: { ...env, EXECUTION: "cmexec1", V19_OUTPUTS_KEY: "k", V19_URL: "https://v19.test" }, stdio: "ignore" });
      expect(readFileSync(join(dir, "curl.log"), "utf8")).toContain("https://v19.test/api/v1/deployments/cmexec1/outputs");
      expect(JSON.parse(readFileSync(join(dir, "body.json"), "utf8"))).toEqual({ outputs: { DbHost: "db.internal", QueueUrl: "https://sqs/q" } });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("Terraform: signature-checked install, per-environment files, applies exactly the reviewed plan and reports only non-sensitive outputs", () => {
    const none = platformDeployWorkflow({ target: "terraform", name: "network", path: "infra/network" });
    if (!none.ok) throw new Error(none.error);
    expect(parse(none.yaml).permissions).toEqual({ contents: "read" }); // no cloud sign-in unless asked
    for (const [cloud, signIn] of [["aws", "Assume the deploy role (OIDC)"], ["azure", "Sign in to Azure (OIDC)"], ["gcp", "Authenticate (Workload Identity Federation)"]] as const) {
      const r = platformDeployWorkflow({ target: "terraform", name: "network", path: "infra/network", cloud, region: "us-east-1" });
      expect(r.ok && parse(r.yaml).jobs.deploy.steps.map((x: { name: string }) => x.name)).toContain(signIn);
    }
    expect(none.yaml).toContain("C874011F0AB405110D02105534365D9472D7468F");
    expect(none.yaml).toMatch(/gpg --batch --verify[\s\S]*sha256sum -c -/);
    const steps = parse(none.yaml).jobs.deploy.steps as Array<{ name: string; run?: string }>;
    const step = (n: string) => steps.find((x) => x.name.startsWith(n))!.run!;
    const dir = mkdtempSync(join(tmpdir(), "v19-tf-"));
    try {
      mkdirSync(join(dir, "bin")); mkdirSync(join(dir, "repo", "infra", "network"), { recursive: true });
      writeFileSync(join(dir, "repo", "infra", "network", "prod.tfvars"), "size = 3\n");
      writeFileSync(join(dir, "repo", "infra", "network", "prod.tfbackend"), "key = \"prod\"\n");
      // Fake terraform: records calls; plan exits with $PLAN_CODE; output -json has a sensitive value.
      writeFileSync(join(dir, "bin", "terraform"), `#!/bin/bash
echo "$*" >> "${dir}/tf.log"
case "$1" in
  plan) exit "\${PLAN_CODE:-2}";;
  show) echo "+ aws_vpc.main";;
  output) echo '{"vpc_id":{"sensitive":false,"type":"string","value":"vpc-123"},"subnets":{"sensitive":false,"value":["a","b"]},"db_password":{"sensitive":true,"value":"hunter2"}}';;
esac
`, { mode: 0o755 });
      writeFileSync(join(dir, "bin", "curl"), `#!/bin/bash\nfor a in "$@"; do case "$a" in @*) cat "\${a#@}" > "${dir}/body.json";; esac; done\n`, { mode: 0o755 });
      const env = (extra: Record<string, string>) => ({ PATH: `${join(dir, "bin")}:${process.env.PATH}`, NAME: "network", DIR: "infra/network", DEPLOY_COMMIT: "b".repeat(40), DEPLOY_ENVIRONMENT: "prod", GITHUB_STEP_SUMMARY: join(dir, "summary"), RUNNER_TEMP: dir, ...extra }) as unknown as NodeJS.ProcessEnv;
      const run = (extra: Record<string, string>) => execFileSync("bash", ["-e", "-c", step("Plan and apply")], { cwd: join(dir, "repo"), env: env(extra), stdio: "ignore" });
      const log = () => readFileSync(join(dir, "tf.log"), "utf8");
      run({ PLAN_CODE: "2" });
      expect(log()).toContain("init -input=false -backend-config=prod.tfbackend");
      expect(log()).toMatch(/plan .*-out=v19\.tfplan -var-file=prod\.tfvars/);
      expect(log()).toContain("apply -input=false -lock-timeout=5m v19.tfplan");
      expect(readFileSync(join(dir, "summary"), "utf8")).toContain("+ aws_vpc.main");
      rmSync(join(dir, "tf.log"));
      run({ PLAN_CODE: "0" });
      expect(log()).not.toContain("apply");
      expect(() => run({ PLAN_CODE: "1" })).toThrow();
      execFileSync("bash", ["-e", "-c", step("Report Terraform outputs")], { cwd: join(dir, "repo"), env: env({ EXECUTION: "cmexec1", V19_OUTPUTS_KEY: "k" }), stdio: "ignore" });
      expect(JSON.parse(readFileSync(join(dir, "body.json"), "utf8"))).toEqual({ outputs: { vpc_id: "vpc-123", subnets: "[\"a\",\"b\"]" } });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

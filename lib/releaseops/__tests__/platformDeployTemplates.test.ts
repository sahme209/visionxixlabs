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
  k8s_service_ingress: { target: "k8s_service_ingress", name: "api", namespace: "shop", port: 3000, host: "api.acme.com", ingressClass: "nginx", tlsSecret: "api-tls", healthPath: "/healthz" },
  azure_web_app: { target: "azure_web_app", name: "shop-web", resourceGroup: "rg-shop" },
  azure_container_apps: { target: "azure_container_apps", name: "shop-api", resourceGroup: "rg-shop", canaryPercent: 20 },
  aws_asg: { target: "aws_asg", name: "web-asg", region: "us-east-1" },
  aws_sam: { target: "aws_sam", name: "orders", region: "us-east-1", path: "services/orders" },
  serverless_framework: { target: "serverless_framework", name: "orders-api", region: "us-east-1", path: "services/orders" },
  cloud_foundry: { target: "cloud_foundry", name: "shop-web", path: "dist", cfOrg: "acme", cfSpace: "prod" },
  aws_cloudformation: { target: "aws_cloudformation", name: "orders-stack", region: "us-east-1", path: "infra/stack.yaml" },
  aws_s3: { target: "aws_s3", name: "www.acme-site.com", region: "us-east-1", path: "dist" },
  terraform: { target: "terraform", name: "network", path: "infra/network", cloud: "aws", region: "us-east-1", runtime: "1.9.8" },
  gitops_image: { target: "gitops_image", name: "api-prod", gitopsRepo: "acme/gitops", gitopsBranch: "main", path: "apps/api/values-prod.yaml", valuesKey: "api.image" },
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
    expect(secrets.every((s) => ["secrets.KUBE_CONFIG", "secrets.SSH_PRIVATE_KEY", "secrets.SSH_KNOWN_HOSTS", "secrets.V19_OUTPUTS_KEY", "secrets.V19_PLAN_KEY", "secrets.V19_SECRETS_KEY", "secrets.V19_GITOPS_TOKEN", "secrets.V19_ARGOCD_TOKEN", "secrets.SERVERLESS_ACCESS_KEY", "secrets.CF_USERNAME", "secrets.CF_PASSWORD"].includes(s))).toBe(true);
    if (["helm", "kustomize", "k8s_service_ingress", "ssh_vm", "gitops_image", "cloud_foundry"].includes(target)) expect(doc.permissions["id-token"]).toBeUndefined();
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
  it("Terraform with V19_PLAN_KEY: sends the plan, waits for V19's approval of that plan and applies only that plan file", () => {
    const r = platformDeployWorkflow({ target: "terraform", name: "network", path: "infra/network" });
    if (!r.ok) throw new Error(r.error);
    const steps = parse(r.yaml).jobs.deploy.steps as Array<{ name: string; run?: string; env?: Record<string, string> }>;
    const plan = steps.find((x) => x.name.startsWith("Plan and apply"))!;
    expect(plan.env).toMatchObject({ V19_PLAN_KEY: "${{ secrets.V19_PLAN_KEY }}", EXECUTION: "${{ inputs.v19_execution }}" });
    const dir = mkdtempSync(join(tmpdir(), "v19-tfgate-"));
    try {
      mkdirSync(join(dir, "bin")); mkdirSync(join(dir, "repo", "infra", "network"), { recursive: true });
      // Fake terraform: show -json prints the plan; with CHANGE=1 the second show differs (the file was swapped).
      writeFileSync(join(dir, "bin", "terraform"), `#!/bin/bash
echo "$*" >> "${dir}/tf.log"
case "$1" in
  plan) exit 2;;
  workspace) echo blue;;
  show) if [ "$2" = "-json" ]; then n=$(cat "${dir}/shows" 2>/dev/null || echo 0); echo $((n+1)) > "${dir}/shows"; if [ "\${CHANGE:-0}" = 1 ] && [ "$n" -ge 1 ]; then echo '{"x":2}'; else echo '{"x":1}'; fi; else echo "+ aws_vpc.main"; fi;;
esac
`, { mode: 0o755 });
      // Fake V19: the plan upload answers a digest; the gate answers $DECISION.
      writeFileSync(join(dir, "bin", "curl"), `#!/bin/bash
echo "$*" >> "${dir}/curl.log"
for a in "$@"; do case "$a" in @*) cp "\${a#@}" "${dir}/last-body.json";; esac; done
case "$*" in
  *terraform/plans*) echo '{"ok":true,"digest":"${"d".repeat(64)}"}';;
  *gates/terraform*) printf '{"decision":"%s","message":"m","retryAfterSeconds":0}\\n' "$DECISION";;
esac
`, { mode: 0o755 });
      const run = (extra: Record<string, string>) => {
        rmSync(join(dir, "shows"), { force: true }); rmSync(join(dir, "tf.log"), { force: true });
        execFileSync("bash", ["-e", "-c", plan.run!], { cwd: join(dir, "repo"), stdio: "ignore", env: {
          PATH: `${join(dir, "bin")}:${process.env.PATH}`, NAME: "network", DIR: "infra/network", DEPLOY_COMMIT: "b".repeat(40), DEPLOY_ENVIRONMENT: "prod",
          GITHUB_REPOSITORY: "acme/infra", GITHUB_STEP_SUMMARY: join(dir, "summary"), RUNNER_TEMP: dir, V19_URL: "https://v19.test", V19_PLAN_KEY: "k", EXECUTION: "cmexec1", V19_APPROVAL_WAIT_MINUTES: "1", ...extra,
        } as unknown as NodeJS.ProcessEnv });
      };
      const applied = () => readFileSync(join(dir, "tf.log"), "utf8").includes("apply -input=false -lock-timeout=5m v19.tfplan");
      run({ DECISION: "approved" });
      expect(applied()).toBe(true);
      const calls = readFileSync(join(dir, "curl.log"), "utf8");
      expect(calls).toContain("https://v19.test/api/v1/terraform/plans");
      expect(calls).toContain("https://v19.test/api/v1/gates/terraform");
      expect(JSON.parse(readFileSync(join(dir, "last-body.json"), "utf8"))).toEqual({ repository: "acme/infra", commit: "b".repeat(40), root: "infra/network", workspace: "blue", environment: "prod", planDigest: "d".repeat(64), execution: "cmexec1" });
      expect(readFileSync(join(dir, "summary"), "utf8")).toContain("V19 approved plan dddddddddddd");
      // Refused: nothing applies.
      expect(() => run({ DECISION: "refused" })).toThrow();
      expect(applied()).toBe(false);
      // Approved, but the plan file changed after it was sent: nothing applies.
      expect(() => run({ DECISION: "approved", CHANGE: "1" })).toThrow();
      expect(applied()).toBe(false);
      // No environment: V19 can't approve a plan for no environment.
      expect(() => run({ DECISION: "approved", DEPLOY_ENVIRONMENT: "" })).toThrow();
      expect(applied()).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("GitOps: commits the checked image to the GitOps branch, waits for Argo CD on that exact commit and reverts by itself", () => {
    const r = platformDeployWorkflow(valid.gitops_image);
    if (!r.ok) throw new Error(r.error);
    const doc = parse(r.yaml);
    expect(doc.permissions).toEqual({ contents: "read" });
    const steps = doc.jobs.deploy.steps as Array<{ name: string; run?: string; uses?: string; if?: string; with?: Record<string, unknown> }>;
    const gitopsCheckout = steps.find((x) => x.with?.repository)!;
    expect(gitopsCheckout.with).toMatchObject({ repository: "acme/gitops", ref: "main", path: "gitops" });
    expect(steps.find((x) => x.name.startsWith("Revert"))!.if).toBe("failure() && steps.commit.outputs.changed == 'true'");
    const step = (n: string) => steps.find((x) => x.name.startsWith(n))!.run!;
    const dir = mkdtempSync(join(tmpdir(), "v19-gitops-"));
    const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...a], { cwd, encoding: "utf8" }).trim();
    try {
      mkdirSync(join(dir, "bin")); mkdirSync(join(dir, "seed", "apps", "api"), { recursive: true });
      writeFileSync(join(dir, "seed", "apps", "api", "values-prod.yaml"), "api:\n  image: {}\n");
      git(dir, "init", "-q", "--bare", "origin.git");
      git(join(dir, "seed"), "init", "-q"); git(join(dir, "seed"), "add", "-A"); git(join(dir, "seed"), "commit", "-q", "-m", "seed");
      git(join(dir, "seed"), "push", "-q", join(dir, "origin.git"), "HEAD:main");
      git(dir, "clone", "-q", join(dir, "origin.git"), "gitops");
      // Someone else pushes first, so the first push is rejected and the step rebases and retries.
      git(join(dir, "seed"), "pull", "-q", join(dir, "origin.git"), "main");
      writeFileSync(join(dir, "seed", "README.md"), "other change\n"); git(join(dir, "seed"), "add", "-A"); git(join(dir, "seed"), "commit", "-q", "-m", "other");
      git(join(dir, "seed"), "push", "-q", join(dir, "origin.git"), "HEAD:main");
      // Fake yq writes what it was asked to set, so the commit has a real change.
      writeFileSync(join(dir, "bin", "yq"), `#!/bin/bash\necho "$2 REPO=$REPO VALUE=$VALUE" > "$3"\n`, { mode: 0o755 });
      const out = join(dir, "out");
      const base = { PATH: `${join(dir, "bin")}:${process.env.PATH}`, HOME: dir, GIT_CONFIG_NOSYSTEM: "1", NAME: "api-prod", GITOPS_REPO: "acme/gitops", GITOPS_BRANCH: "main", TARGET_PATH: "apps/api/values-prod.yaml", DEPLOY_COMMIT: "b".repeat(40), DEPLOY_ENVIRONMENT: "prod", GITHUB_STEP_SUMMARY: join(dir, "summary"), GITHUB_OUTPUT: out };
      const run = (name: string, extra: Record<string, string> = {}) => execFileSync("bash", ["-e", "-c", step(name)], { cwd: join(dir, "gitops"), env: { ...base, ...extra } as unknown as NodeJS.ProcessEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      const outputs = () => Object.fromEntries(readFileSync(out, "utf8").trim().split("\n").map((l) => l.split("=")));
      const image = `ghcr.io/acme/api@sha256:${"a".repeat(64)}`;
      run("Commit the checked image", { ARTIFACT: image, EXECUTION: "cmexec1" });
      const pushed = git(dir + "/origin.git", "log", "-1", "--format=%H%n%B", "main");
      expect(pushed).toContain(`Deploy ${image} to prod`);
      expect(pushed).toContain(`Source-Commit: ${"b".repeat(40)}`);
      expect(pushed).toContain("V19-Deployment: cmexec1");
      expect(git(dir + "/origin.git", "log", "--format=%s", "main")).toContain("other");
      expect(git(dir + "/origin.git", "show", "main:apps/api/values-prod.yaml")).toContain(`.api.image.digest = strenv(VALUE) REPO=ghcr.io/acme/api VALUE=sha256:${"a".repeat(64)}`);
      const first = outputs();
      expect(first).toMatchObject({ changed: "true", sha: pushed.split("\n")[0] });
      // The same image again is not a new commit.
      writeFileSync(out, ""); run("Commit the checked image", { ARTIFACT: image, EXECUTION: "" });
      expect(outputs()).toMatchObject({ changed: "false", sha: first.sha });
      expect(() => run("Commit the checked image", { ARTIFACT: "ghcr.io/acme/api", EXECUTION: "" })).toThrow();
      // Argo CD: skipped when not configured; healthy only on the exact commit; degraded fails; a bad server is refused.
      writeFileSync(join(dir, "bin", "curl"), `#!/bin/bash\necho "$*" >> "${dir}/curl.log"\necho "$ARGO_REPLY"\n`, { mode: 0o755 });
      const argo = (reply: object, extra: Record<string, string> = {}) => run("Wait for Argo CD", { SHA: first.sha, ARGOCD_SERVER: "https://argocd.acme.test", ARGOCD_TOKEN: "t", ARGO_REPLY: JSON.stringify(reply), ...extra });
      expect(run("Wait for Argo CD", { SHA: first.sha })).toContain("Not waiting for Argo CD");
      expect(argo({ status: { sync: { revision: first.sha, status: "Synced" }, health: { status: "Healthy" } } })).toContain("Synced Healthy");
      expect(readFileSync(join(dir, "curl.log"), "utf8")).toContain("https://argocd.acme.test/api/v1/applications/api-prod?refresh=normal");
      expect(() => argo({ status: { sync: { revision: first.sha, status: "Synced" }, health: { status: "Degraded" } } })).toThrow();
      expect(() => argo({}, { ARGOCD_SERVER: "http://argocd.acme.test/$(id)" })).toThrow();
      // Revert puts the previous file back on the branch.
      run("Revert the commit", { SHA: first.sha });
      expect(git(dir + "/origin.git", "log", "-1", "--format=%s", "main")).toMatch(/^Revert "Deploy /);
      expect(git(dir + "/origin.git", "show", "main:apps/api/values-prod.yaml")).toBe("api:\n  image: {}");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("GitOps: an overlay folder uses kustomize edit set image, and unsafe inputs are refused", () => {
    const r = platformDeployWorkflow({ target: "gitops_image", name: "api-prod", gitopsRepo: "acme/gitops", path: "apps/api/prod", imageName: "ghcr.io/acme/api" });
    expect(r.ok && r.yaml).toContain('kustomize edit set image "$IMAGE_NAME=$ARTIFACT"');
    const bad: Array<Partial<PlatformTemplateInput>> = [{ gitopsRepo: "acme" }, { gitopsRepo: "acme/gitops;rm" }, { gitopsBranch: "-x" }, { gitopsBranch: "a..b" }, { gitopsBranch: "$(id)" }, { path: "../x.yaml" }, { path: undefined }, { valuesKey: "a;b" }, { path: "apps/api/prod", imageName: undefined }];
    for (const b of bad) expect(platformDeployWorkflow({ ...valid.gitops_image, ...b }).ok, JSON.stringify(b)).toBe(false);
  });
  it("Serverless Framework: deploys the environment as the stage, needs a key only for version 4 and reports the stack outputs", () => {
    const r = platformDeployWorkflow(valid.serverless_framework);
    if (!r.ok) throw new Error(r.error);
    const steps = parse(r.yaml).jobs.deploy.steps as Array<{ name: string; run?: string }>;
    const step = (n: string) => steps.find((x) => x.name.startsWith(n))!.run!;
    expect(steps.map((x) => x.name)).toContain("Assume the deploy role (OIDC)");
    expect(steps.map((x) => x.name)).toContain("Report the service outputs to V19");
    const dir = mkdtempSync(join(tmpdir(), "v19-sls-"));
    try {
      mkdirSync(join(dir, "bin")); mkdirSync(join(dir, "repo", "services", "orders"), { recursive: true });
      writeFileSync(join(dir, "repo", "services", "orders", "serverless.yml"), "service: orders-api\n");
      writeFileSync(join(dir, "bin", "npx"), `#!/bin/bash\necho "npx $*" >> "${dir}/calls.log"\n`, { mode: 0o755 });
      writeFileSync(join(dir, "bin", "aws"), `#!/bin/bash\necho "aws $*" >> "${dir}/calls.log"\necho "\${STACK_STATUS:-UPDATE_COMPLETE}"\n`, { mode: 0o755 });
      const run = (extra: Record<string, string>) => execFileSync("bash", ["-e", "-c", step("Deploy with the Serverless Framework")], { cwd: join(dir, "repo"), env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, NAME: "orders-api", SERVICE_DIR: "services/orders", REGION: "us-east-1", SLS_VERSION: "3.39.0", DEPLOY_COMMIT: "b".repeat(40), DEPLOY_ENVIRONMENT: "prod", GITHUB_ENV: join(dir, "env"), GITHUB_STEP_SUMMARY: join(dir, "summary"), ...extra } as unknown as NodeJS.ProcessEnv, stdio: "ignore" });
      run({});
      const calls = readFileSync(join(dir, "calls.log"), "utf8");
      expect(calls).toContain("npx --yes serverless@3.39.0 deploy --stage prod --region us-east-1 --conceal");
      expect(calls).toContain("--stack-name orders-api-prod");
      expect(readFileSync(join(dir, "env"), "utf8")).toBe("STAGE=prod\n");
      expect(() => run({ STACK_STATUS: "UPDATE_ROLLBACK_COMPLETE" })).toThrow();
      expect(() => run({ SLS_VERSION: "4.4.0", SERVERLESS_ACCESS_KEY: "" })).toThrow();
      run({ SLS_VERSION: "4.4.0", SERVERLESS_ACCESS_KEY: "k", DEPLOY_ENVIRONMENT: "" });
      expect(readFileSync(join(dir, "calls.log"), "utf8")).toContain("serverless@4.4.0 deploy --stage dev");
      expect(() => run({ SERVICE_DIR: "." })).toThrow(); // no serverless configuration there
    } finally { rmSync(dir, { recursive: true, force: true }); }
    expect(platformDeployWorkflow({ ...valid.serverless_framework, runtime: "latest" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.serverless_framework, runtime: "2.72.0" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.serverless_framework, region: undefined }).ok).toBe(false);
  });

  it("Cloud Foundry: rolling push with per-environment vars, cancels a failed push and labels the app with the commit", () => {
    const r = platformDeployWorkflow(valid.cloud_foundry);
    if (!r.ok) throw new Error(r.error);
    expect(parse(r.yaml).permissions).toEqual({ contents: "read" });
    expect(r.yaml).toContain("signed-by=/usr/share/keyrings/cloudfoundry-cli.gpg");
    const steps = parse(r.yaml).jobs.deploy.steps as Array<{ name: string; run?: string }>;
    const step = (n: string) => steps.find((x) => x.name.startsWith(n))!.run!;
    const dir = mkdtempSync(join(tmpdir(), "v19-cf-"));
    try {
      mkdirSync(join(dir, "bin")); mkdirSync(join(dir, "repo", "dist"), { recursive: true });
      writeFileSync(join(dir, "repo", "dist", "manifest.yml"), "applications: []\n");
      writeFileSync(join(dir, "repo", "dist", "vars-prod.yml"), "instances: 3\n");
      writeFileSync(join(dir, "bin", "cf"), `#!/bin/bash\necho "cf $*" >> "${dir}/cf.log"\nif [ "$1" = push ] && [ -n "$PUSH_FAILS" ]; then exit 1; fi\n`, { mode: 0o755 });
      const base = { PATH: `${join(dir, "bin")}:${process.env.PATH}`, NAME: "shop-web", DEPLOY_COMMIT: "b".repeat(40), DEPLOY_ENVIRONMENT: "prod", GITHUB_STEP_SUMMARY: join(dir, "summary") };
      const run = (name: string, extra: Record<string, string>) => execFileSync("bash", ["-e", "-c", step(name)], { cwd: join(dir, "repo"), env: { ...base, ...extra } as unknown as NodeJS.ProcessEnv, stdio: "ignore" });
      const signIn = { CF_API: "https://api.sys.acme.test", CF_USERNAME: "u", CF_PASSWORD: "p", ORG: "acme", SPACE: "prod" };
      run("Sign in to Cloud Foundry", signIn);
      expect(() => run("Sign in to Cloud Foundry", { ...signIn, CF_API: "http://x;id" })).toThrow();
      expect(() => run("Sign in to Cloud Foundry", { ...signIn, CF_PASSWORD: "" })).toThrow();
      run("Push with a rolling deployment", { APP_DIR: "dist" });
      const log = readFileSync(join(dir, "cf.log"), "utf8");
      expect(log).toContain("cf target -o acme -s prod");
      expect(log).toContain("cf push shop-web -f manifest.yml --vars-file vars-prod.yml --strategy rolling");
      expect(log).toContain(`cf set-label app shop-web v19-commit=${"b".repeat(40)}`);
      rmSync(join(dir, "cf.log"));
      expect(() => run("Push with a rolling deployment", { APP_DIR: "dist", PUSH_FAILS: "1" })).toThrow();
      const failed = readFileSync(join(dir, "cf.log"), "utf8");
      expect(failed).toContain("cf cancel-deployment shop-web");
      expect(failed).not.toContain("set-label");
    } finally { rmSync(dir, { recursive: true, force: true }); }
    expect(platformDeployWorkflow({ ...valid.cloud_foundry, cfOrg: "a b" }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.cloud_foundry, cfSpace: undefined }).ok).toBe(false);
    expect(platformDeployWorkflow({ ...valid.cloud_foundry, name: "$(id)" }).ok).toBe(false);
  });
  it("Kubernetes Service and Ingress: builds the manifests from fields, shows the diff, checks endpoints and the host, and puts back what was there", () => {
    const r = platformDeployWorkflow(valid.k8s_service_ingress);
    if (!r.ok) throw new Error(r.error);
    const steps = parse(r.yaml).jobs.deploy.steps as Array<{ name: string; run?: string; env?: Record<string, string> }>;
    const step = (n: string) => steps.find((x) => x.name.startsWith(n))!;
    const dir = mkdtempSync(join(tmpdir(), "v19-k8snet-"));
    try {
      mkdirSync(join(dir, "bin"));
      const base = { PATH: `${join(dir, "bin")}:${process.env.PATH}`, NAME: "api", DEPLOY_COMMIT: "b".repeat(40), RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, "summary") };
      const run = (n: string, extra: Record<string, string> = {}) => execFileSync("bash", ["-e", "-c", step(n).run!], { env: { ...base, ...(step(n).env ?? {}), ...extra } as unknown as NodeJS.ProcessEnv, stdio: "ignore" });
      run("Write the Service and Ingress");
      const docs = readFileSync(join(dir, "v19-network.yaml"), "utf8").split(/^---$/m).map((d) => parse(d));
      expect(docs[0]).toMatchObject({ kind: "Service", metadata: { name: "api", namespace: "shop", annotations: { "v19.dev/commit": "b".repeat(40) } }, spec: { selector: { app: "api" }, ports: [{ port: 80, targetPort: 3000 }] } });
      expect(docs[1]).toMatchObject({ kind: "Ingress", spec: { ingressClassName: "nginx", tls: [{ hosts: ["api.acme.com"], secretName: "api-tls" }], rules: [{ host: "api.acme.com" }] } });
      // Fake kubectl: the Service exists already, the Ingress is new; endpoints and address come from env.
      writeFileSync(join(dir, "bin", "kubectl"), `#!/bin/bash
echo "kubectl $*" >> "${dir}/k.log"
case "$*" in
  "diff "*) echo "+  targetPort: 3000"; exit 1;;
  *"get service api") exit 0;;
  *"get service api -o yaml") echo "kind: Service";;
  *"get ingress api") exit 1;;
  *"get endpointslices"*) printf "$READY";;
  *"get ingress api -o jsonpath"*) echo "lb.acme.test";;
esac
`, { mode: 0o755 });
      writeFileSync(join(dir, "bin", "curl"), `#!/bin/bash\necho "curl $*" >> "${dir}/k.log"\n[ -z "$CURL_FAILS" ]\n`, { mode: 0o755 });
      writeFileSync(join(dir, "bin", "sleep"), "#!/bin/bash\n", { mode: 0o755 });
      run("Show what changes");
      expect(readFileSync(join(dir, "summary"), "utf8")).toMatch(/Applied manifest[\s\S]*kind: Ingress[\s\S]*\+  targetPort: 3000/);
      expect(readFileSync(join(dir, "v19-previous.yaml"), "utf8")).toContain("kind: Service");
      expect(readFileSync(join(dir, "v19-new-kinds"), "utf8")).toBe("ingress\n");
      run("Apply, check", { READY: "true\\n" });
      expect(readFileSync(join(dir, "k.log"), "utf8")).toContain("--connect-to api.acme.com::lb.acme.test: https://api.acme.com/healthz");
      rmSync(join(dir, "k.log"));
      expect(() => run("Apply, check", { READY: "true\\n", CURL_FAILS: "1" })).toThrow();
      const restored = readFileSync(join(dir, "k.log"), "utf8");
      expect(restored).toContain(`kubectl apply -f ${join(dir, "v19-previous.yaml")}`);
      expect(restored).toContain("kubectl -n shop delete ingress api --ignore-not-found");
      rmSync(join(dir, "k.log"));
      expect(() => run("Apply, check", { READY: "" })).toThrow();
      expect(readFileSync(join(dir, "k.log"), "utf8")).not.toContain("curl");
    } finally { rmSync(dir, { recursive: true, force: true }); }
    const serviceOnly = platformDeployWorkflow({ target: "k8s_service_ingress", name: "api", namespace: "shop", selector: "app.kubernetes.io/name=api" });
    expect(serviceOnly.ok && serviceOnly.yaml).not.toContain("kind: Ingress");
    expect(serviceOnly.ok && serviceOnly.yaml).toContain("selector: { app.kubernetes.io/name: api }");
    for (const bad of [{ selector: "app" }, { selector: "a=b;c" }, { host: "a b" }, { ingressClass: "Nginx" }, { tlsSecret: "x", host: undefined }, { namespace: undefined }]) {
      expect(platformDeployWorkflow({ ...valid.k8s_service_ingress, ...bad }).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

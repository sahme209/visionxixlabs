import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { kubernetesRolloutWorkflow, ROLLOUT_STRATEGIES } from "../kubernetesRolloutTemplates";
import { serverlessDeployWorkflow, SERVERLESS_PLATFORMS } from "../serverlessDeployTemplates";
import { platformDeployWorkflow, type PlatformTemplateInput } from "../platformDeployTemplates";

const platform: PlatformTemplateInput[] = [
  { target: "helm", name: "api", namespace: "shop", path: "charts/api" },
  { target: "kustomize", name: "api", namespace: "shop", path: "deploy/prod", imageName: "ghcr.io/acme/api" },
  { target: "k8s_service_ingress", name: "api", namespace: "shop", host: "api.acme.com" },
  { target: "azure_web_app", name: "api", resourceGroup: "rg-shop" },
  { target: "azure_container_apps", name: "api", resourceGroup: "rg-shop" },
  { target: "aws_asg", name: "web-asg", region: "us-east-1" },
  { target: "aws_sam", name: "orders", region: "us-east-1" },
  { target: "aws_cloudformation", name: "orders-stack", region: "us-east-1", path: "infra/stack.yaml" },
  { target: "aws_s3", name: "www.acme-site.com", region: "us-east-1", path: "dist" },
  { target: "terraform", name: "network", path: "infra/network", cloud: "aws", region: "us-east-1" },
  { target: "gitops_image", name: "api-prod", gitopsRepo: "acme/gitops", path: "apps/api/prod", imageName: "ghcr.io/acme/api" },
  { target: "gitops_image", name: "api-prod", gitopsRepo: "acme/gitops", path: "apps/api/values-prod.yaml" },
  { target: "serverless_framework", name: "orders-api", region: "us-east-1" },
  { target: "cloud_foundry", name: "shop-web", cfOrg: "acme", cfSpace: "prod" },
  { target: "gcp_functions", name: "fn", region: "europe-west1", runtime: "nodejs22" },
  { target: "gcp_mig", name: "web-mig", region: "europe-west1" },
  { target: "ssh_vm", host: "app1.example.com", user: "deploy", appDir: "/srv/app", service: "app" },
];
const all: Array<[string, string]> = [
  ...ROLLOUT_STRATEGIES.map((s) => { const r = kubernetesRolloutWorkflow({ strategy: s.id, namespace: "shop", deployment: "api", container: "web" }); return [`k8s ${s.id}`, r.ok ? r.yaml : ""] as [string, string]; }),
  ...SERVERLESS_PLATFORMS.map((p) => { const r = serverlessDeployWorkflow({ platform: p.id, name: "api", region: "us-east-1", resourceGroup: "rg" }); return [p.id, r.ok ? r.yaml : ""] as [string, string]; }),
  ...platform.map((i) => { const r = platformDeployWorkflow(i); return [i.target, r.ok ? r.yaml : ""] as [string, string]; }),
];

/** The input names governedDeploy.ts sends to a workflow target, read from its source so drift fails here. */
function dispatchedInputs(): string[] {
  const src = readFileSync(join(__dirname, "..", "governedDeploy.ts"), "utf8");
  const block = src.match(/inputs: workflowTarget \? \{([\s\S]*?)\}/);
  expect(block).not.toBeNull();
  return [...block![1].matchAll(/^\s*([a-z0-9_]+):/gm)].map((m) => m[1]);
}

const DIGEST = `sha256:${"a".repeat(64)}`;
const COMMIT = "b".repeat(40);

/** Runs one generated step's bash the way a runner would, returning exit status, output and GITHUB_ENV. */
function runStep(yaml: string, stepName: string, env: Record<string, string>) {
  const step = parse(yaml).jobs.deploy.steps.find((s: { name: string }) => s.name === stepName);
  expect(step, stepName).toBeTruthy();
  const dir = mkdtempSync(join(tmpdir(), "v19-step-"));
  const githubEnv = join(dir, "env");
  writeFileSync(githubEnv, "");
  try {
    const out = execFileSync("bash", ["-e", "-c", step.run], { env: { PATH: process.env.PATH ?? "", GITHUB_ENV: githubEnv, GITHUB_SHA: "c".repeat(40), ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, out, githubEnv: readFileSync(githubEnv, "utf8") };
  } catch (e) {
    const err = e as { stdout?: string };
    return { ok: false, out: err.stdout ?? "", githubEnv: readFileSync(githubEnv, "utf8") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("generated templates accept V19's workflow-target dispatch", () => {
  it("V19 dispatches exactly environment, commit, digest and v19_execution", () => {
    expect(dispatchedInputs().sort()).toEqual(["commit", "digest", "environment", "v19_execution"]);
  });

  it.each(all)("%s declares every input V19 sends and requires none it does not", (_name, yaml) => {
    expect(yaml).not.toBe("");
    const inputs = parse(yaml).on.workflow_dispatch.inputs as Record<string, { required: boolean; type: string }>;
    for (const name of dispatchedInputs()) expect(inputs[name], name).toMatchObject({ required: false, type: "string" });
    for (const [name, def] of Object.entries(inputs)) expect(def.required, `${name} must not be required`).toBe(false);
  });

  it.each(all)("%s deploys the dispatched commit, not the branch head", (_name, yaml) => {
    const steps = parse(yaml).jobs.deploy.steps as Array<{ name: string; uses?: string; with?: Record<string, unknown>; run?: string }>;
    expect(steps[0].name).toBe("Check what V19 sent");
    // The application's own repository is checked out at the dispatched commit; a GitOps repository at its branch head.
    for (const s of steps.filter((x) => x.uses?.startsWith("actions/checkout@") && !x.with?.repository)) expect(s.with?.ref).toBe("${{ inputs.commit || github.sha }}");
    for (const s of steps.slice(1)) expect(s.run ?? "", s.name).not.toContain("GITHUB_SHA");
  });

  it("checks what V19 sent and falls back to the run's own commit for a manual start", () => {
    const [, yaml] = all[0];
    const sent = runStep(yaml, "Check what V19 sent", { INPUT_COMMIT: COMMIT, INPUT_DIGEST: DIGEST, INPUT_ENVIRONMENT: "prod", INPUT_EXECUTION: "cmabc123" });
    expect(sent.ok).toBe(true);
    expect(sent.githubEnv).toBe(`DEPLOY_COMMIT=${COMMIT}\nDEPLOY_ENVIRONMENT=prod\n`);
    expect(sent.out).toContain("to prod (V19 deployment cmabc123)");
    expect(runStep(yaml, "Check what V19 sent", {}).githubEnv).toBe(`DEPLOY_COMMIT=${"c".repeat(40)}\nDEPLOY_ENVIRONMENT=\n`);
    const refusals: Array<Record<string, string>> = [{ INPUT_COMMIT: "main" }, { INPUT_DIGEST: "sha256:short" }, { INPUT_ENVIRONMENT: "Prod; rm -rf /" }, { INPUT_EXECUTION: "$(id)" }];
    for (const bad of refusals) {
      expect(runStep(yaml, "Check what V19 sent", bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it.each([["k8s rolling", "IMAGE"], ["aws_lambda", "IMAGE"], ["helm", "ARTIFACT"]])("%s finds the image by the digest V19 checked", (name, variable) => {
    const yaml = all.find(([n]) => n === name)![1];
    const byDigest = runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: "", INPUT_DIGEST: DIGEST, IMAGE_REPOSITORY: "ghcr.io/acme/api" });
    expect(byDigest.ok).toBe(true);
    expect(byDigest.githubEnv).toBe(`${variable}=ghcr.io/acme/api@${DIGEST}\n`);
    expect(runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: "ghcr.io/acme/api:1.2", INPUT_DIGEST: "", IMAGE_REPOSITORY: "" }).githubEnv).toBe(`${variable}=ghcr.io/acme/api:1.2\n`);
    // Refusals: no repository variable, nothing at all, a hand-given image that is not the checked digest, a bad reference.
    expect(runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: "", INPUT_DIGEST: DIGEST, IMAGE_REPOSITORY: "" }).out).toContain("V19_IMAGE_REPOSITORY");
    expect(runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: "", INPUT_DIGEST: "", IMAGE_REPOSITORY: "ghcr.io/acme/api" }).ok).toBe(false);
    expect(runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: `ghcr.io/acme/api@sha256:${"f".repeat(64)}`, INPUT_DIGEST: DIGEST, IMAGE_REPOSITORY: "" }).out).toContain("not the digest V19 checked");
    const bad = runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: "evil;$(id)", INPUT_DIGEST: "", IMAGE_REPOSITORY: "" });
    expect(bad.ok).toBe(false);
    expect(bad.githubEnv).toBe("");
  });

  it("finds the AMI or instance template the build tagged with the commit, after signing in", () => {
    const asg = parse(all.find(([n]) => n === "aws_asg")![1]).jobs.deploy.steps.map((s: { name: string }) => s.name);
    expect(asg.slice(0, 4)).toEqual(["Check what V19 sent", "Load V19 variables", "Assume the deploy role (OIDC)", "Resolve what to deploy"]);
    expect(all.find(([n]) => n === "aws_asg")![1]).toContain("Name=tag:v19-commit,Values=$DEPLOY_COMMIT");
    const mig = parse(all.find(([n]) => n === "gcp_mig")![1]).jobs.deploy.steps.map((s: { name: string }) => s.name);
    expect(mig.slice(0, 4)).toEqual(["Check what V19 sent", "Load V19 variables", "Authenticate (Workload Identity Federation)", "Resolve what to deploy"]);
    expect(all.find(([n]) => n === "gcp_mig")![1]).toContain("properties.labels.v19-commit=$DEPLOY_COMMIT");
    // A hand-given AMI still works and is still checked.
    const yaml = all.find(([n]) => n === "aws_asg")![1];
    expect(runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: "ami-0123456789abcdef0", INPUT_DIGEST: "" }).githubEnv).toBe("ARTIFACT=ami-0123456789abcdef0\n");
    expect(runStep(yaml, "Resolve what to deploy", { INPUT_VALUE: "ami-nope", INPUT_DIGEST: "" }).ok).toBe(false);
  });

  it("loads v19_variables into the job, refusing reserved names and newline smuggling", () => {
    const yaml = all.find(([n]) => n === "aws_asg")![1];
    const vars = JSON.stringify({ API_URL: "https://api.example.test", PATH: "/evil", "bad-name": "x", MULTI: "line1\nFAKE=injected" });
    const r = runStep(yaml, "Load V19 variables", { INPUT_VARIABLES: vars });
    expect(r.ok).toBe(true);
    const lines = r.githubEnv.split("\n");
    expect(lines).toContain("https://api.example.test");
    expect(lines.filter((l) => /^[A-Z_]+<</.test(l)).map((l) => l.split("<<")[0])).toEqual(["API_URL", "MULTI"]);
    expect(r.githubEnv).not.toContain("/evil");
    expect(lines).not.toContain("FAKE=injected<<");
    expect(runStep(yaml, "Load V19 variables", { INPUT_VARIABLES: "[1]" }).ok).toBe(false);
  });

  it("fills secret://v19/ variables from V19 for this deployment, masked, and stops when it can't", () => {
    const yaml = all.find(([n]) => n === "aws_asg")![1];
    const bin = mkdtempSync(join(tmpdir(), "v19-curl-"));
    try {
      writeFileSync(join(bin, "curl"), `#!/bin/bash\necho "$@" > "${bin}/args"\necho '{"ok":true,"data":{"secrets":{"db-password":"s3cr3t"},"missing":[]}}'\n`, { mode: 0o755 });
      const env = { PATH: `${bin}:${process.env.PATH ?? ""}`, V19_EXECUTION: "exec_1", V19_SECRETS_KEY: "vxl_key", V19_URL: "https://v19.test" };
      const r = runStep(yaml, "Load V19 variables", { ...env, INPUT_VARIABLES: JSON.stringify({ DB_PASSWORD: "secret://v19/db-password", API_URL: "https://x" }) });
      expect(r.ok).toBe(true);
      expect(r.out).toContain("::add-mask::s3cr3t");
      expect(r.githubEnv.split("\n")).toContain("s3cr3t");
      expect(r.githubEnv).not.toContain("secret://v19/");
      expect(readFileSync(join(bin, "args"), "utf8")).toContain("https://v19.test/api/v1/deployments/exec_1/secrets");
      expect(runStep(yaml, "Load V19 variables", { ...env, INPUT_VARIABLES: JSON.stringify({ OTHER: "secret://v19/missing" }) }).ok).toBe(false);
      expect(runStep(yaml, "Load V19 variables", { ...env, V19_SECRETS_KEY: "", INPUT_VARIABLES: JSON.stringify({ DB_PASSWORD: "secret://v19/db-password" }) }).ok).toBe(false);
    } finally { rmSync(bin, { recursive: true, force: true }); }
  });

  it("every generated run script is valid bash", () => {
    for (const [name, yaml] of all) {
      for (const s of parse(yaml).jobs.deploy.steps as Array<{ name: string; run?: string }>) {
        if (s.run) expect(() => execFileSync("bash", ["-n", "-c", s.run!]), `${name}: ${s.name}`).not.toThrow();
      }
    }
  });
});

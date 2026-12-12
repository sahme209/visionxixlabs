/**
 * Manifests for the real-cluster acceptance test, built from the files V19 ships so the test runs exactly
 * what a customer would apply. Only the values the shipped files mark EDIT (and V19's address) change;
 * the gate Job's script and the Flagger webhook shape are taken as they are.
 */
import { readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parse, stringify } from "yaml";

const ROOT = join(__dirname, "..", "..", "..", "..");
export const SHIPPED_GATE_JOB = join(ROOT, "deploy/kubernetes/v19-gate/argocd-presync-job.yaml");
export const SHIPPED_FLAGGER = join(ROOT, "deploy/kubernetes/v19-gate/flagger-canary-webhook.yaml");
export const AGENT_CHART = join(ROOT, "deploy/kubernetes/v19-agent");
export const RENDER_SCRIPT = join(ROOT, "deploy/kubernetes/v19-render/render.sh");

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface GateValues { v19Url: string; cluster: string; environment: string; name: string; repository: string; commit: string }

/** The shipped Argo CD PreSync Job with the EDIT values filled in. Nothing else changes. */
export function gateJobFor(values: GateValues, shipped = readFileSync(SHIPPED_GATE_JOB, "utf8")): Obj {
  const job = parse(shipped) as Obj;
  const set: Record<string, string> = {
    V19_URL: values.v19Url, CLUSTER: values.cluster, ENVIRONMENT: values.environment,
    NAME: values.name, REPOSITORY: values.repository, COMMIT: values.commit,
  };
  const container = job.spec.template.spec.containers[0];
  for (const e of container.env as Obj[]) if (e.name in set) e.value = set[e.name];
  const missing = Object.keys(set).filter((k) => !(container.env as Obj[]).some((e) => e.name === k));
  if (missing.length) throw new Error(`shipped gate Job has no ${missing.join(", ")}`);
  return job;
}

export interface FlaggerValues { v19Url: string; cluster: string; environment: string; repository: string; commit: string; apiKey: string }

/** The shipped Canary's two V19 webhooks, pointed at V19 and with their metadata filled in. */
export function flaggerWebhooksFor(values: FlaggerValues, shipped = readFileSync(SHIPPED_FLAGGER, "utf8")): Obj[] {
  const canary = parse(shipped) as Obj;
  const hooks = canary.spec.analysis.webhooks as Obj[];
  return hooks.map((h) => ({
    ...h,
    url: String(h.url).replace(/^https:\/\/visionxixlabs\.com/, values.v19Url),
    metadata: {
      ...h.metadata,
      cluster: values.cluster, environment: values.environment, commit: values.commit,
      repository: values.repository, v19_api_key: values.apiKey,
    },
  }));
}

/** A small Deployment that carries one plain env value, so the agent's sealing can be checked. */
export function webDeployment(name: string, plainEnv: string): Obj {
  return {
    apiVersion: "apps/v1", kind: "Deployment",
    metadata: { name, labels: { app: name } },
    spec: {
      replicas: 1,
      selector: { matchLabels: { app: name } },
      template: {
        metadata: { labels: { app: name } },
        spec: { containers: [{ name: "web", image: "registry.k8s.io/pause:3.10", env: [{ name: "E2E_PLAIN_VALUE", value: plainEnv }], resources: { requests: { cpu: "5m", memory: "8Mi" } } }] },
      },
    },
  };
}

/** Writes one folder per app into a fresh git repository and makes it a bare repo under gitRoot/app.git. */
export function buildGitRepo(gitRoot: string, apps: Record<string, Obj[]>): string {
  const work = join(gitRoot, "work");
  rmSync(gitRoot, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  for (const [dir, docs] of Object.entries(apps)) {
    mkdirSync(join(work, dir), { recursive: true });
    docs.forEach((d, i) => writeFileSync(join(work, dir, `${String(i).padStart(2, "0")}-${String(d.kind).toLowerCase()}.yaml`), stringify(d)));
  }
  const git = (args: string[], cwd = work) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
  git(["init", "-q", "-b", "main"]);
  git(["add", "."]);
  git(["-c", "commit.gpgsign=false", "-c", "user.name=V19 e2e", "-c", "user.email=e2e@example.invalid", "commit", "-q", "-m", "apps"]);
  git(["clone", "-q", "--bare", work, join(gitRoot, "app.git")], gitRoot);
  return git(["rev-parse", "HEAD"]);
}

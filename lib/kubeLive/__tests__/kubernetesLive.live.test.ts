/**
 * Real-cluster acceptance of V19's Kubernetes pieces, in a throwaway kind cluster on a GitHub-hosted runner
 * (.github/workflows/kubernetes-live-acceptance.yml). Skipped everywhere else (needs KUBE_E2E=1).
 *
 * What runs for real: Kubernetes, Argo CD, Flagger, the shipped Argo CD PreSync gate Job (deploy/kubernetes/
 * v19-gate), the shipped Flagger confirm webhooks, and the shipped V19 Kubernetes agent Helm chart
 * (deploy/kubernetes/v19-agent). V19 itself is a stand-in (./e2e/standIn.ts) answering with V19's real pure
 * rules (parseKubernetesWaiting, parseFlaggerWebhook, kubernetesAnswer, flaggerStatus, parseAgentReport);
 * the test plays the approver. The database, approvals and audit behind the gate have their own tests.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { ADMISSION_APPROVED_IMAGE, ADMISSION_NAMESPACE, startStandIn, type StandIn } from "./e2e/standIn";
import { AGENT_CHART, RENDER_SCRIPT, buildGitRepo, flaggerWebhooksFor, gateJobFor, webDeployment } from "./e2e/clusterManifests";

const enabled = process.env.KUBE_E2E === "1";
const HOST_IP = process.env.KIND_HOST_IP ?? "";
const COMMIT = (process.env.E2E_COMMIT ?? "").toLowerCase();
const REPOSITORY = "sahme209/visionxixlabs";
const KEY = `v19_e2e_${Date.now().toString(36)}`;
const PORT = 8719;
const V19_URL = `http://v19.v19-e2e.svc.cluster.local:${PORT}`;
const CLUSTER = "kind-e2e";
const PLANTED = { secret: "planted-secret-value-e2e", config: "planted-config-value-e2e", env: "planted-env-value-e2e" };

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const receipt: Array<{ at: string; step: string; detail: unknown }> = [];
const note = (step: string, detail: unknown) => receipt.push({ at: new Date().toISOString(), step, detail });

// Every command is async: the stand-in answers the cluster from this same process, so blocking would stall it.
async function run(cmd: string, args: string[], input?: string, env?: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, env: env ? { ...process.env, ...env } : process.env }, (err, stdout, stderr) => (err ? reject(new Error(`${cmd} ${args.slice(0, 3).join(" ")}: ${stderr || err.message}`)) : resolve(stdout)));
    child.stdin?.end(input ?? "");
  });
}
const kubectl = (...args: string[]) => run("kubectl", args);
const apply = (docs: Obj[]) => run("kubectl", ["apply", "-f", "-"], docs.map((d) => stringify(d)).join("---\n"));
const getJson = async (...args: string[]): Promise<Obj | null> => { try { return JSON.parse(await kubectl("get", ...args, "-o", "json")); } catch { return null; } };
const exists = async (...args: string[]) => (await getJson(...args)) !== null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(label: string, timeoutMs: number, probe: () => Promise<T | null | undefined | false> | T | null | undefined | false): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await sleep(3000);
  }
}
const envOf = (deploy: Obj | null) => (deploy?.spec?.template?.spec?.containers?.[0]?.env ?? []) as Array<{ name: string; value?: string }>;

let standIn: StandIn; let gitHead = "";

describe.skipIf(!enabled)("V19 Kubernetes pieces in a real cluster", () => {
  beforeAll(async () => {
    expect(HOST_IP).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    expect(COMMIT).toMatch(/^[0-9a-f]{40}$/);
    const gitRoot = join(mkdtempSync(join(tmpdir(), "v19-kube-e2e-")), "git");
    const app = (name: string) => [webDeployment("web", PLANTED.env), gateJobFor({ v19Url: V19_URL, cluster: CLUSTER, environment: "staging", name, repository: REPOSITORY, commit: COMMIT })];
    gitHead = buildGitRepo(gitRoot, { approved: app("web-approved"), refused: app("web-refused") });
    standIn = await startStandIn({ apiKey: KEY, gitRoot, host: "0.0.0.0", port: PORT });

    // Pods reach the stand-in on the runner through a Service with a hand-made EndpointSlice.
    await apply([
      { apiVersion: "v1", kind: "Namespace", metadata: { name: "v19-e2e" } },
      { apiVersion: "v1", kind: "Service", metadata: { name: "v19", namespace: "v19-e2e" }, spec: { ports: [{ name: "http", port: PORT, targetPort: PORT }] } },
      { apiVersion: "discovery.k8s.io/v1", kind: "EndpointSlice", metadata: { name: "v19-host", namespace: "v19-e2e", labels: { "kubernetes.io/service-name": "v19" } }, addressType: "IPv4", ports: [{ name: "http", port: PORT, protocol: "TCP" }], endpoints: [{ addresses: [HOST_IP] }] },
      ...["e2e-approved", "e2e-refused", "e2e-flagger", ADMISSION_NAMESPACE, "v19"].map((name) => ({ apiVersion: "v1", kind: "Namespace", metadata: { name } })),
      ...["e2e-approved", "e2e-refused"].map((namespace) => ({ apiVersion: "v1", kind: "Secret", metadata: { name: "v19-gate", namespace }, stringData: { key: KEY } })),
      { apiVersion: "v1", kind: "Secret", metadata: { name: "v19-agent", namespace: "v19" }, stringData: { "api-key": KEY } },
      { apiVersion: "v1", kind: "Secret", metadata: { name: "planted", namespace: "e2e-approved" }, stringData: { password: PLANTED.secret } },
      { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "planted", namespace: "e2e-approved" }, data: { setting: PLANTED.config } },
    ]);
    await run("helm", ["install", "v19-agent", AGENT_CHART, "-n", "v19", "--set", `clusterName=${CLUSTER}`, "--set", `v19Url=${V19_URL}`, "--set", "environment=staging",
      "--set", "admission.enabled=true", "--set", "admission.mode=enforce", "--set", `admission.namespaces={${ADMISSION_NAMESPACE}}`, "--set", "admission.whenUnknown=deny", "--wait", "--timeout", "180s"]);
    note("setup", { gitHead, commit: COMMIT, hostIp: HOST_IP });
  }, 300_000);

  afterAll(async () => {
    const latest = standIn?.reports.filter((r) => r.ok).at(-1)?.report;
    note("stand-in", {
      asks: standIn?.asks, refusedAuth: standIn?.refusedAuth,
      reports: standIn?.reports.map((r) => ({ at: r.at, ok: r.ok, error: r.error, objects: r.report?.objects.length ?? 0 })),
      latestObjects: latest?.objects.map((o) => ({ kind: o.kind, namespace: o.namespace, name: o.name, revision: o.revision })),
    });
    if (process.env.RECEIPT) writeFileSync(process.env.RECEIPT, JSON.stringify({ schema: "v19.kubernetes-live-acceptance/1", observations: receipt }, null, 2));
    await standIn?.close();
  });

  const application = (name: string, path: string, namespace: string) => ({
    apiVersion: "argoproj.io/v1alpha1", kind: "Application", metadata: { name, namespace: "argocd" },
    spec: {
      project: "default",
      source: { repoURL: `${V19_URL}/git/app.git`, targetRevision: "main", path },
      destination: { server: "https://kubernetes.default.svc", namespace },
      syncPolicy: { automated: {} },
    },
  });
  const opPhase = async (name: string) => (await getJson("application", name, "-n", "argocd"))?.status?.operationState?.phase as string | undefined;
  const asksFor = (name: string, step = "rollout") => standIn.asks.filter((a) => a.name === name && a.step === step);

  it("Argo CD: the sync waits inside the cluster while V19 decides, then goes ahead once approved", async () => {
    await apply([application("web-approved", "approved", "e2e-approved")]);
    await until("two questions from the PreSync Job", 300_000, () => asksFor("web-approved").length >= 2);
    const phaseWhileWaiting = await opPhase("web-approved");
    note("argocd waiting", { phase: phaseWhileWaiting, asks: asksFor("web-approved").length, deploymentExists: await exists("deployment", "web", "-n", "e2e-approved") });
    expect(phaseWhileWaiting).toBe("Running");
    expect(await exists("deployment", "web", "-n", "e2e-approved")).toBe(false);
    expect(asksFor("web-approved").every((a) => a.route === "kubernetes" && a.source === "argocd" && a.commit === COMMIT && a.namespace === "e2e-approved")).toBe(true);

    standIn.decide("web-approved", "rollout", "approved");
    await until("the approved sync to succeed", 180_000, async () => (await opPhase("web-approved")) === "Succeeded");
    note("argocd approved", { phase: await opPhase("web-approved"), deploymentExists: await exists("deployment", "web", "-n", "e2e-approved") });
    expect(await exists("deployment", "web", "-n", "e2e-approved")).toBe(true);
  }, 600_000);

  it("Argo CD: the sync stops and nothing is applied when V19 refuses", async () => {
    await apply([application("web-refused", "refused", "e2e-refused")]);
    await until("a question from the PreSync Job", 300_000, () => asksFor("web-refused").length >= 1);
    standIn.decide("web-refused", "rollout", "refused");
    // Argo CD retries a failed automated sync (default limit 5, with backoff), so between attempts the phase
    // stays Running. What matters: the PreSync hook failed, and the sync phase never applied anything.
    const failed = await until("the refused PreSync hook to fail", 300_000, async () => {
      const op = (await getJson("application", "web-refused", "-n", "argocd"))?.status?.operationState;
      const hookFailed = (op?.syncResult?.resources ?? []).some((r: { hookType?: string; hookPhase?: string }) => r.hookType === "PreSync" && (r.hookPhase === "Failed" || r.hookPhase === "Error"));
      return op?.phase === "Failed" || op?.phase === "Error" || hookFailed ? op : null;
    });
    note("argocd refused", { phase: failed.phase, message: failed.message, deploymentExists: await exists("deployment", "web", "-n", "e2e-refused") });
    expect((failed.syncResult?.resources ?? []).some((r: { syncPhase?: string; kind?: string }) => r.syncPhase === "Sync" && r.kind === "Deployment")).toBe(false);
    expect(await exists("deployment", "web", "-n", "e2e-refused")).toBe(false);
    expect(asksFor("web-refused").at(-1)?.decision).toBe("refused");
  }, 600_000);

  it("Flagger: the canary waits at confirm-rollout and confirm-promotion until V19 approves each", async () => {
    const webhooks = flaggerWebhooksFor({ v19Url: V19_URL, cluster: CLUSTER, environment: "staging", repository: REPOSITORY, commit: COMMIT, apiKey: KEY });
    await apply([
      {
        apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "podinfo", namespace: "e2e-flagger" },
        spec: {
          replicas: 1, selector: { matchLabels: { app: "podinfo" } },
          template: { metadata: { labels: { app: "podinfo" } }, spec: { containers: [{ name: "podinfo", image: "ghcr.io/stefanprodan/podinfo:6.9.2", ports: [{ name: "http", containerPort: 9898 }], resources: { requests: { cpu: "5m", memory: "16Mi" } } }] } },
        },
      },
      {
        apiVersion: "flagger.app/v1beta1", kind: "Canary", metadata: { name: "podinfo", namespace: "e2e-flagger" },
        spec: {
          provider: "kubernetes",
          targetRef: { apiVersion: "apps/v1", kind: "Deployment", name: "podinfo" },
          progressDeadlineSeconds: 600,
          service: { port: 9898, portDiscovery: true },
          analysis: { interval: "10s", threshold: 5, iterations: 2, webhooks },
        },
      },
    ]);
    const phase = async () => (await getJson("canary", "podinfo", "-n", "e2e-flagger"))?.status?.phase as string | undefined;
    const primaryHasRevision = async () => envOf(await getJson("deployment", "podinfo-primary", "-n", "e2e-flagger")).some((e) => e.name === "E2E_REVISION" && e.value === "2");
    await until("the canary to initialize", 300_000, async () => (await phase()) === "Initialized");

    await kubectl("-n", "e2e-flagger", "set", "env", "deployment/podinfo", "E2E_REVISION=2");
    await until("two confirm-rollout questions", 240_000, () => asksFor("podinfo").length >= 2);
    note("flagger waiting for rollout", { phase: await phase(), asks: asksFor("podinfo").length, primaryHasRevision: await primaryHasRevision() });
    expect(await primaryHasRevision()).toBe(false);
    expect(asksFor("podinfo").every((a) => a.route === "flagger" && a.revision === COMMIT)).toBe(true);

    standIn.decide("podinfo", "rollout", "approved");
    await until("a confirm-promotion question", 300_000, () => asksFor("podinfo", "promotion").length >= 1);
    note("flagger waiting for promotion", { phase: await phase(), asks: asksFor("podinfo", "promotion").length, primaryHasRevision: await primaryHasRevision() });
    expect(await primaryHasRevision()).toBe(false);

    standIn.decide("podinfo", "promotion", "approved");
    await until("the canary to succeed", 300_000, async () => (await phase()) === "Succeeded" && (await primaryHasRevision()));
    note("flagger promoted", { phase: await phase(), primaryHasRevision: await primaryHasRevision() });
  }, 900_000);

  it("the V19 Kubernetes agent reports live objects, never Secrets, with plain values sealed", async () => {
    const report = await until("an agent report with the synced app", 180_000, () => {
      const r = standIn.reports.filter((x) => x.ok).at(-1);
      const objs = r?.report?.objects ?? [];
      const app = objs.find((o) => o.kind === "Application" && o.name === "web-approved");
      return app?.revision && objs.some((o) => o.kind === "Deployment" && o.namespace === "e2e-approved") && objs.some((o) => o.kind === "ConfigMap" && o.name === "planted") ? r : null;
    });
    const objs = report.report!.objects;
    note("agent report", { objects: objs.length, kinds: [...new Set(objs.map((o) => o.kind))].sort(), unreadable: report.report!.unreadable, agentVersion: report.report!.agentVersion });
    expect(standIn.reports.every((r) => r.ok)).toBe(true);
    expect(standIn.refusedAuth).toBe(0);
    expect(report.report!.cluster).toBe(CLUSTER);
    expect(report.report!.unreadable).toEqual([]);
    expect(objs.some((o) => (o.kind as string) === "Secret")).toBe(false);
    for (const value of Object.values(PLANTED)) expect(report.raw.includes(value)).toBe(false);
    const config = objs.find((o) => o.kind === "ConfigMap" && o.name === "planted");
    expect(String((config?.spec?.data as Record<string, unknown> | undefined)?.setting)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(objs.find((o) => o.kind === "Application" && o.name === "web-approved")?.revision).toBe(gitHead);
  }, 300_000);

  it("the V19 admission guard refuses an image V19 never approved and lets the approved one in", async () => {
    const deploy = (name: string, image: string) => run("kubectl", ["-n", ADMISSION_NAMESPACE, "create", "deployment", name, `--image=${image}`]).then(() => "created", (e: Error) => e.message);
    // The guard refuses everything as "not known" until the agent's first report brings V19's policy back.
    const approved = await until("the approved image to be let in", 180_000, async () => ((await deploy("web-approved", ADMISSION_APPROVED_IMAGE)) === "created" ? "created" : null));
    const refused = await deploy("web-unapproved", "registry.example.com/shop/web:9.9.9-hotfix");
    note("admission guard", { approved, refused: refused.slice(0, 400) });
    expect(approved).toBe("created");
    expect(refused).toContain("V19 admission guard");
    expect(refused).toContain("not in a manifest V19 approved");
    expect(await getJson("deployment", "web-unapproved", "-n", ADMISSION_NAMESPACE)).toBeNull();
    const record = await until("the refusal to reach V19", 120_000, () => standIn.reports.flatMap((r) => r.report?.admissions ?? []).find((a) => a.decision === "denied" && a.name === "web-unapproved") ?? null);
    expect(record).toMatchObject({ namespace: ADMISSION_NAMESPACE, kind: "Deployment", images: ["registry.example.com/shop/web:9.9.9-hotfix"] });
  }, 400_000);

  it("the V19 render step renders a real chart with helm in CI and V19 keeps it with no plain Secret value", async () => {
    const out = await run("bash", [RENDER_SCRIPT, "helm", AGENT_CHART, "--set", "clusterName=kind-e2e", "--set", `v19Url=${V19_URL}`], undefined, {
      V19_URL: standIn.url, V19_API_KEY: KEY, V19_REPOSITORY: REPOSITORY, V19_COMMIT: COMMIT,
    });
    const render = standIn.renders.at(-1);
    note("render step", { answer: out.trim(), ok: render?.ok, objects: render?.upload?.objects, renderer: render?.upload?.renderer });
    expect(render?.ok).toBe(true);
    expect(render?.upload).toMatchObject({ repository: REPOSITORY, commit: COMMIT, renderer: "helm" });
    expect(render!.upload!.objects).toBeGreaterThan(2);
    expect(render!.upload!.manifests).toMatch(/kind: Deployment/);
    expect(JSON.parse(out)).toMatchObject({ ok: true });
  }, 120_000);
});

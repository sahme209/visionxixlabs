/**
 * Checks the plumbing of the real-cluster acceptance test on every CI run, so the kind job only fails for
 * cluster reasons: the stand-in answers with V19's real rules, serves git over smart HTTP, and the manifests
 * are the shipped files with only their EDIT values filled in.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStandIn, type StandIn } from "./e2e/standIn";
import { SHIPPED_FLAGGER, SHIPPED_GATE_JOB, buildGitRepo, flaggerWebhooksFor, gateJobFor, webDeployment } from "./e2e/clusterManifests";

const KEY = "v19_e2e_test_key";
const COMMIT = "a".repeat(40);
let dir: string; let standIn: StandIn;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "v19-standin-"));
  buildGitRepo(join(dir, "git"), { approved: [webDeployment("web", "plain-env")] });
  standIn = await startStandIn({ apiKey: KEY, gitRoot: join(dir, "git") });
});
afterAll(async () => { await standIn.close(); rmSync(dir, { recursive: true, force: true }); });

const post = (path: string, body: unknown, auth = true) => fetch(`${standIn.url}${path}`, {
  method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${KEY}` } : {}) }, body: JSON.stringify(body),
});

describe("V19 stand-in for the kind acceptance test", () => {
  const ask = { source: "argocd", cluster: "kind-e2e", namespace: "e2e-approved", name: "web-approved", commit: COMMIT, repository: "acme/web", environment: "staging" };

  it("answers the gate Job with V19's own words: waiting, then approved", async () => {
    const waiting = await (await post("/api/v1/gates/kubernetes", ask)).json();
    expect(waiting).toMatchObject({ ok: true, decision: "waiting", message: "Waiting for approval in V19.", retryAfterSeconds: 15 });
    standIn.decide("web-approved", "rollout", "approved");
    const approved = await (await post("/api/v1/gates/kubernetes", ask)).json();
    expect(approved).toMatchObject({ decision: "approved", message: "Approved in V19. Go ahead." });
    expect(standIn.asks.filter((a) => a.name === "web-approved").map((a) => a.decision)).toEqual(["waiting", "approved"]);
  });

  it("refuses with the reason, and the Job's case statement would exit 1", async () => {
    standIn.decide("web-refused", "rollout", "refused");
    const text = await (await post("/api/v1/gates/kubernetes", { ...ask, name: "web-refused" })).text();
    expect(text).toContain('"decision":"refused"');
    expect(JSON.parse(text).message).toBe("Not approved in V19 (rejected). Stop this rollout.");
  });

  it("checks the key and the body like V19", async () => {
    expect((await post("/api/v1/gates/kubernetes", ask, false)).status).toBe(401);
    expect((await post("/api/v1/gates/kubernetes", { ...ask, commit: "", revision: "" })).status).toBe(400);
  });

  it("answers Flagger with 423 while waiting and 200 once approved, key from metadata", async () => {
    const body = { name: "podinfo", namespace: "e2e-flagger", phase: "Progressing", metadata: { cluster: "kind-e2e", environment: "staging", commit: COMMIT, v19_api_key: KEY } };
    const res = await fetch(`${standIn.url}/api/v1/gates/flagger`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(res.status).toBe(423);
    standIn.decide("podinfo", "rollout", "approved");
    const again = await fetch(`${standIn.url}/api/v1/gates/flagger`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect(again.status).toBe(200);
    const promo = await fetch(`${standIn.url}/api/v1/gates/flagger`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, metadata: { ...body.metadata, step: "promotion" } }) });
    expect(promo.status).toBe(423);
  });

  it("reads agent reports with parseAgentReport and refuses Secrets", async () => {
    const report = { cluster: "kind-e2e", agentVersion: "0.1.0", namespaces: ["default"], objects: [{ apiVersion: "v1", kind: "ConfigMap", namespace: "default", name: "c", labels: {}, spec: { a: "sha256:" + "0".repeat(64) }, status: {}, warnings: [] }] };
    const ok = await (await post("/api/v1/kubernetes/agent/report", report)).json();
    expect(ok).toMatchObject({ ok: true, intervalSeconds: 10 });
    const bad = await post("/api/v1/kubernetes/agent/report", { ...report, objects: [{ kind: "Secret", name: "s" }] });
    expect(bad.status).toBe(400);
    expect(standIn.reports.at(-1)).toMatchObject({ ok: false, error: "secrets_not_accepted" });
  });

  it("serves the app repository over smart HTTP, so Argo CD can clone it", async () => {
    const out = join(dir, "clone");
    const env: Record<string, string | undefined> = { ...process.env, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" };
    delete env.http_proxy; delete env.HTTP_PROXY;
    // Async on purpose: the stand-in answers from this same process.
    await promisify(execFile)("git", ["clone", "-q", `${standIn.url}/git/app.git`, out], { env: env as NodeJS.ProcessEnv, timeout: 20_000 });
    expect(readFileSync(join(out, "approved", "00-deployment.yaml"), "utf8")).toContain("E2E_PLAIN_VALUE");
  });
});

describe("cluster manifests come from the shipped files", () => {
  it("the gate Job keeps the shipped script and hook, with only the EDIT values filled in", () => {
    const shipped = parse(readFileSync(SHIPPED_GATE_JOB, "utf8"));
    const job = gateJobFor({ v19Url: "http://v19.example:8719", cluster: "kind-e2e", environment: "staging", name: "web", repository: "acme/web", commit: COMMIT });
    const c = job.spec.template.spec.containers[0], s = shipped.spec.template.spec.containers[0];
    expect(c.args).toEqual(s.args);
    expect(c.command).toEqual(s.command);
    expect(c.image).toBe(s.image);
    expect(job.metadata.annotations).toEqual(shipped.metadata.annotations);
    expect(Object.fromEntries(c.env.filter((e: { value?: string }) => e.value !== undefined).map((e: { name: string; value: string }) => [e.name, e.value]))).toMatchObject({ V19_URL: "http://v19.example:8719", COMMIT, NAME: "web", SOURCE: "argocd" });
  });

  it("the Flagger webhooks keep their types and point at V19", () => {
    const hooks = flaggerWebhooksFor({ v19Url: "http://v19.example:8719", cluster: "kind-e2e", environment: "staging", repository: "acme/web", commit: COMMIT, apiKey: KEY });
    const shipped = parse(readFileSync(SHIPPED_FLAGGER, "utf8")).spec.analysis.webhooks;
    expect(hooks.map((h) => h.type)).toEqual(shipped.map((h: { type: string }) => h.type));
    expect(hooks.every((h) => h.url === "http://v19.example:8719/api/v1/gates/flagger")).toBe(true);
    expect(hooks[1].metadata.step).toBe("promotion");
  });
});

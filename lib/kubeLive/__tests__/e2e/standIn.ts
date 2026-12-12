/**
 * A stand-in for V19 used by the real-cluster acceptance test (kubernetesLive.live.test.ts, run by
 * .github/workflows/kubernetes-live-acceptance.yml in a throwaway kind cluster).
 *
 * It answers the same three endpoints the cluster talks to, with V19's real pure rules:
 * - POST /api/v1/gates/kubernetes: parseKubernetesWaiting + kubernetesAnswer (what the Argo CD PreSync Job asks)
 * - POST /api/v1/gates/flagger: parseFlaggerWebhook + kubernetesAnswer + flaggerStatus (Flagger confirm webhooks)
 * - POST /api/v1/kubernetes/agent/report: parseAgentReport (what the V19 Kubernetes agent sends)
 * - POST /api/v1/kubernetes/rendered: parseRenderUpload (what the V19 render step sends from CI)
 * and serves a git repository over smart HTTP (`git http-backend`) at /git/ so Argo CD can sync from it.
 *
 * What it does NOT stand in for honestly: the decision itself. The test decides (`decide`), where V19 would
 * open a request and wait for a person. Database, approvals and audit have their own tests.
 */
import { parseRenderUpload, type KubeRenderUpload } from "../../../kubeReview/kubeRender";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { flaggerStatus, kubernetesAnswer, parseFlaggerWebhook, parseKubernetesWaiting, type KubernetesDecision } from "@/lib/externalGates/kubernetesGate";
import { parseAgentReport, type KubeAgentReport } from "@/lib/kubeLive/kubeLiveKernel";
import { buildAdmissionPolicy } from "@/lib/kubeLive/admissionPolicy";

/** The one image V19 "approved" for the guarded namespace in the admission guard case. */
export const ADMISSION_APPROVED_IMAGE = "registry.example.com/shop/web:1.0.0";
export const ADMISSION_NAMESPACE = "e2e-guarded";

export interface GateAsk {
  at: string;
  route: "kubernetes" | "flagger";
  source: string;
  name: string;
  namespace: string;
  step: "rollout" | "promotion";
  revision: string;
  commit: string | null;
  decision: KubernetesDecision;
}

export interface AgentReportSeen {
  at: string;
  ok: boolean;
  error: string | null;
  report: KubeAgentReport | null;
  /** The raw body as received, kept only for the newest report (checked for planted plain values). */
  raw: string;
}

export interface StandIn {
  url: string;
  asks: GateAsk[];
  reports: AgentReportSeen[];
  renders: Array<{ ok: boolean; error: string | null; upload: KubeRenderUpload | null }>;
  refusedAuth: number;
  decide(name: string, step: "rollout" | "promotion", decision: KubernetesDecision): void;
  close(): Promise<void>;
}

const MAX_BODY = 8 * 1024 * 1024;

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    req.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BODY) { reject(new Error("body_too_large")); req.destroy(); return; } chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

/** The gate row a decision stands for, so kubernetesAnswer words it exactly as V19 does. */
function gateFor(decision: KubernetesDecision) {
  if (decision === "approved") return { gate: { state: "reported", result: "succeeded", lastError: null }, refusal: null };
  if (decision === "refused") return { gate: { state: "reported", result: "failed", lastError: "rejected" }, refusal: "rejected" };
  return { gate: { state: "waiting", result: null, lastError: null }, refusal: null };
}

/** Runs `git http-backend` as CGI for one request (smart HTTP, read-only: receive-pack stays off). */
async function gitBackend(req: IncomingMessage, res: ServerResponse, root: string, body: Buffer) {
  const url = new URL(req.url ?? "/", "http://stand-in");
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    GIT_PROJECT_ROOT: root,
    GIT_HTTP_EXPORT_ALL: "1",
    PATH_INFO: url.pathname.slice("/git".length),
    REQUEST_METHOD: req.method ?? "GET",
    QUERY_STRING: url.search.replace(/^\?/, ""),
    CONTENT_TYPE: req.headers["content-type"] ?? "",
    CONTENT_LENGTH: String(body.length),
    REMOTE_ADDR: req.socket.remoteAddress ?? "",
  };
  if (req.headers["content-encoding"]) env.HTTP_CONTENT_ENCODING = String(req.headers["content-encoding"]);
  if (req.headers["git-protocol"]) env.GIT_PROTOCOL = String(req.headers["git-protocol"]);
  const child = spawn("git", ["http-backend"], { env: env as NodeJS.ProcessEnv });
  const out: Buffer[] = [];
  child.stdout.on("data", (c: Buffer) => out.push(c));
  child.stdin.end(body);
  const code = await new Promise<number>((resolve) => child.on("close", (c) => resolve(c ?? 1)));
  const all = Buffer.concat(out);
  let split = all.indexOf("\r\n\r\n"); let sep = 4;
  if (split < 0) { split = all.indexOf("\n\n"); sep = 2; }
  if (code !== 0 && split < 0) { res.writeHead(500); res.end(); return; }
  const headers: Record<string, string> = {}; let status = 200;
  for (const line of all.subarray(0, split).toString("utf8").split(/\r?\n/)) {
    const i = line.indexOf(":"); if (i < 0) continue;
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
    if (k.toLowerCase() === "status") status = Number.parseInt(v, 10) || 200; else headers[k] = v;
  }
  res.writeHead(status, headers);
  res.end(all.subarray(split + sep));
}

export async function startStandIn(opts: { apiKey: string; gitRoot: string; host?: string; port?: number }): Promise<StandIn> {
  const decisions = new Map<string, KubernetesDecision>();
  const asks: GateAsk[] = []; const reports: AgentReportSeen[] = []; const renders: StandIn["renders"] = [];
  const state = { refusedAuth: 0 };
  const authorized = (req: IncomingMessage, bodyKey?: unknown) => {
    const header = req.headers.authorization ?? (typeof bodyKey === "string" ? `Bearer ${bodyKey.trim()}` : "");
    const ok = header === `Bearer ${opts.apiKey}`;
    if (!ok) state.refusedAuth += 1;
    return ok;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    const body = await readBody(req);
    if (path.startsWith("/git/")) return gitBackend(req, res, opts.gitRoot, body);
    if (req.method !== "POST") return json(res, 404, { ok: false, error: "not_found" });
    let parsedBody: unknown = null;
    try { parsedBody = JSON.parse(body.toString("utf8")); } catch { /* answered below */ }

    if (path === "/api/v1/gates/kubernetes" || path === "/api/v1/gates/flagger") {
      const flagger = path.endsWith("/flagger");
      const meta = flagger && parsedBody && typeof parsedBody === "object" ? (parsedBody as { metadata?: Record<string, unknown> }).metadata : undefined;
      if (!authorized(req, meta?.v19_api_key)) return json(res, 401, { ok: false, error: "invalid_api_key" });
      const parsed = flagger ? parseFlaggerWebhook(parsedBody) : parseKubernetesWaiting(parsedBody);
      if (!parsed.ok) return json(res, 400, { ok: false, error: parsed.error });
      const w = parsed.value;
      const decision = decisions.get(`${w.name}#${w.step}`) ?? "waiting";
      asks.push({ at: new Date().toISOString(), route: flagger ? "flagger" : "kubernetes", source: w.source, name: w.name, namespace: w.namespace, step: w.step, revision: w.revision, commit: w.commit, decision });
      const { gate, refusal } = gateFor(decision);
      const answer = kubernetesAnswer(gate, null, refusal);
      const reply = { ok: flagger ? answer.decision === "approved" : true, gateId: `e2e-${w.name}-${w.step}`, requestId: null, ...answer };
      return json(res, flagger ? flaggerStatus(answer) : 200, reply);
    }

    if (path === "/api/v1/kubernetes/agent/report") {
      if (!authorized(req)) return json(res, 401, { ok: false, error: "invalid_api_key" });
      const parsed = parseAgentReport(parsedBody);
      const raw = body.toString("utf8");
      for (const r of reports) r.raw = "";
      reports.push({ at: new Date().toISOString(), ok: parsed.ok, error: parsed.ok ? null : parsed.error, report: parsed.ok ? parsed.value : null, raw });
      if (!parsed.ok) return json(res, 400, { ok: false, error: parsed.error });
      // The agent waits at least 10 seconds between reports; ask for the shortest so the test is quick.
      // Admission policy from V19's real kernel: one approved Deployment in the guarded namespace plus what runs.
      const admission = parsed.value.wantsAdmission
        ? buildAdmissionPolicy([{ kind: "Deployment", namespace: ADMISSION_NAMESPACE, spec: { template: { spec: { containers: [{ name: "web", image: ADMISSION_APPROVED_IMAGE }] } } } }], parsed.value.objects, "complete", new Date())
        : undefined;
      return json(res, 200, { ok: true, clusterId: "e2e", objects: parsed.value.objects.length, intervalSeconds: 10, ...(admission ? { admission } : {}) });
    }
    if (path === "/api/v1/kubernetes/rendered") {
      if (!authorized(req)) return json(res, 401, { ok: false, error: "invalid_api_key" });
      const parsed = parseRenderUpload(parsedBody);
      renders.push({ ok: parsed.ok, error: parsed.ok ? null : parsed.error, upload: parsed.ok ? parsed.value : null });
      if (!parsed.ok) return json(res, 400, { ok: false, error: parsed.error });
      return json(res, 200, { ok: true, id: "e2e-render", objects: parsed.value.objects, digest: parsed.value.digest, sealedSecretValues: parsed.value.sealedSecretValues, replaced: false });
    }
    return json(res, 404, { ok: false, error: "not_found" });
  };

  const server: Server = createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { ok: false, error: "stand_in_failed" }); else res.end(); }); });
  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, host, resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`,
    asks, reports, renders,
    get refusedAuth() { return state.refusedAuth; },
    decide: (name, step, decision) => { decisions.set(`${name}#${step}`, decision); },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// The GitHub Marketplace action (integrations/github-action): its metadata and the real deploy.sh run
// against a local stand-in for the V19 API.
import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

const DIR = join(process.cwd(), "integrations/github-action");
const SCRIPT = join(DIR, "deploy.sh");
const KEY = "v19_test_key_do_not_print";

type Seen = { method: string; url: string; auth: string | undefined; idem: string | undefined; body: string };
type Reply = { status: number; body: unknown };

let server: Server | null = null;
afterEach(() => { server?.close(); server = null; });

async function serve(handler: (req: Seen, n: number) => Reply): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((req: IncomingMessage, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const s: Seen = { method: req.method!, url: req.url!, auth: req.headers.authorization, idem: req.headers["idempotency-key"] as string | undefined, body };
      seen.push(s);
      const r = handler(s, seen.length);
      res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const addr = server!.address() as { port: number };
  return { url: `http://127.0.0.1:${addr.port}`, seen };
}

function run(env: Record<string, string>): Promise<{ code: number; stdout: string; outputs: Record<string, string>; summary: string }> {
  const dir = mkdtempSync(join(tmpdir(), "v19-action-"));
  const outFile = join(dir, "out"); const sumFile = join(dir, "sum");
  writeFileSync(outFile, ""); writeFileSync(sumFile, "");
  return new Promise((resolve) => {
    const childEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH!, GITHUB_OUTPUT: outFile, GITHUB_STEP_SUMMARY: sumFile, V19_API_KEY: KEY, V19_REPOSITORY: "acme/payments-api", V19_ENVIRONMENT: "production", V19_REF: "main", V19_REF_KIND: "branch", V19_IDEMPOTENCY_KEY: "gh-1-2-production", V19_POLL_SECONDS: "1", V19_TIMEOUT_MINUTES: "1", ...env };
    const child = spawn("bash", [SCRIPT], { env: childEnv, stdio: "pipe" });
    let stdout = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stdout += c; });
    child.on("close", (code) => {
      const outputs = Object.fromEntries(readFileSync(outFile, "utf8").trim().split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      resolve({ code: code ?? -1, stdout, outputs, summary: readFileSync(sumFile, "utf8") });
    });
  });
}

const started = (id: string, extra: Record<string, unknown> = {}) => ({ status: 200, body: { ok: true, data: { execution: { id, status: "queued", workflowUrl: null }, ...extra } } });
const progress = (status: string, conclusion: string | null = null) => ({ status: 200, body: { ok: true, data: { id: "dep_1", status, conclusion, rollbackStatus: null, workflowUrl: "https://github.com/acme/payments-api/actions/runs/9" } } });

describe("GitHub Marketplace action metadata", () => {
  const meta = parse(readFileSync(join(DIR, "action.yml"), "utf8"));
  it("is a single composite action with Marketplace branding", () => {
    expect(meta.runs.using).toBe("composite");
    expect(meta.branding).toEqual({ icon: "shield", color: "gray-dark" });
    expect(meta.description.length).toBeLessThanOrEqual(125);
  });
  it("requires only the key and environment, and passes the key through env, never the command line", () => {
    const required = Object.entries(meta.inputs as Record<string, { required?: boolean }>).filter(([, v]) => v.required).map(([k]) => k);
    expect(required).toEqual(["api-key", "environment"]);
    const step = meta.runs.steps[0];
    expect(step.env.V19_API_KEY).toBe("${{ inputs.api-key }}");
    expect(step.run).not.toContain("api-key");
  });
});

describe("deploy.sh", () => {
  it("starts the deployment, follows it and passes when it succeeds", async () => {
    const { url, seen } = await serve((req, n) => req.method === "POST" ? started("dep_1") : progress(n < 3 ? "in_progress" : "completed", n < 3 ? null : "success"));
    const r = await run({ V19_ENDPOINT: url });
    expect(r.code).toBe(0);
    expect(r.outputs).toMatchObject({ "deployment-id": "dep_1", status: "completed", conclusion: "success" });
    expect(seen[0].auth).toBe(`Bearer ${KEY}`);
    expect(seen[0].idem).toBe("gh-1-2-production");
    expect(JSON.parse(seen[0].body)).toEqual({ repository: "acme/payments-api", environment: "production", ref: "main", refKind: "branch" });
    expect(seen.slice(1).every((s) => s.method === "GET" && s.url === "/api/v1/deployments/dep_1")).toBe(true);
    // The runner hides ::add-mask:: commands and masks the value everywhere else.
    expect(r.stdout.replace(`::add-mask::${KEY}`, "")).not.toContain(KEY);
  });

  it("waits for approval by retrying with the same key, then follows the deployment", async () => {
    const { url, seen } = await serve((req, n) => {
      if (req.method === "POST" && n < 3) return { status: 409, body: { ok: false, error: "deploy_approval_required", requiredApprovals: 1, commitSha: "abc123", approvalRequestId: "apr_7" } };
      if (req.method === "POST") return started("dep_1");
      return progress("completed", "success");
    });
    const r = await run({ V19_ENDPOINT: url, V19_CHANGE_TICKET: "CHG-1042" });
    expect(r.code).toBe(0);
    const posts = seen.filter((s) => s.method === "POST");
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map((p) => p.idem))).toEqual(new Set(["gh-1-2-production"]));
    expect(JSON.parse(posts[0].body).changeTicket).toBe("CHG-1042");
    expect(r.outputs["approval-request-id"]).toBe("apr_7");
    expect(r.stdout).toContain("cannot approve it");
    expect(r.summary).toContain("apr_7");
  });

  it("stops with the approval request when told not to wait", async () => {
    const { url, seen } = await serve(() => ({ status: 409, body: { ok: false, error: "deploy_approval_required", requiredApprovals: 2, commitSha: "abc123", approvalRequestId: "apr_8" } }));
    const r = await run({ V19_ENDPOINT: url, V19_WAIT_FOR_APPROVAL: "false" });
    expect(r.code).toBe(1);
    expect(seen).toHaveLength(1);
    expect(r.stdout).toContain("needs 2 approval(s)");
    expect(r.outputs["approval-request-id"]).toBe("apr_8");
  });

  it("fails on any other refusal without retrying", async () => {
    const { url, seen } = await serve(() => ({ status: 409, body: { ok: false, error: "change_freeze_active", message: "Production is frozen until Monday." } }));
    const r = await run({ V19_ENDPOINT: url });
    expect(r.code).toBe(1);
    expect(seen).toHaveLength(1);
    expect(r.stdout).toContain("change_freeze_active: Production is frozen until Monday.");
  });

  it("fails the job when the deployment finishes without success", async () => {
    const { url } = await serve((req) => req.method === "POST" ? started("dep_1") : { status: 200, body: { ok: true, data: { id: "dep_1", status: "completed", conclusion: "failure", rollbackStatus: "rolled_back" } } });
    const r = await run({ V19_ENDPOINT: url });
    expect(r.code).toBe(1);
    expect(r.outputs.conclusion).toBe("failure");
    expect(r.stdout).toContain("rollback: rolled_back");
  });

  it("returns right after starting when not waiting for completion, and says when a re-run replayed", async () => {
    const { url, seen } = await serve(() => started("dep_2", { replayed: true }));
    const r = await run({ V19_ENDPOINT: url, V19_WAIT_FOR_COMPLETION: "false" });
    expect(r.code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(r.outputs["deployment-id"]).toBe("dep_2");
    expect(r.stdout).toContain("nothing new was deployed");
  });

  it("refuses plain http to anything but localhost, and bad slugs, before calling V19", async () => {
    for (const env of <Record<string, string>[]>[{ V19_ENDPOINT: "http://example.com" }, { V19_ENDPOINT: "https://visionxixlabs.com/api" }, { V19_ENDPOINT: "https://visionxixlabs.com", V19_ENVIRONMENT: "Prod!" }, { V19_ENDPOINT: "https://visionxixlabs.com", V19_IDEMPOTENCY_KEY: "short" }]) {
      const r = await run(env);
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("::error");
    }
  });
});

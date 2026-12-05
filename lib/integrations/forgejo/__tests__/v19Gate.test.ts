// V19 Code: protected jobs on a forge without environment reviewers ask V19 for a person's approval
// (scripts/v19-gate/gate.sh). Every path except a person's approval must stop the job.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

const root = process.cwd();
const GATE = join(root, "scripts/v19-gate/gate.sh");
const SHA = "c".repeat(40);

type Reply = { status: number; body: unknown };
let script: { create: Reply; polls: Reply[] } = { create: { status: 201, body: {} }, polls: [] };
const seen: Array<{ method: string; url: string; auth: string; body: string }> = [];
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", auth: String(req.headers.authorization ?? ""), body });
      const reply = req.method === "POST" && req.url === "/api/v1/governance/requests" ? script.create : script.polls.shift() ?? { status: 200, body: { request: { status: "pending" } } };
      res.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

function run(args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn("bash", [GATE, ...args], {
      env: {
        PATH: process.env.PATH ?? "", V19_API_URL: base, V19_API_KEY: "test-key", RUNNER_TEMP: mkdtempSync(join(tmpdir(), "v19-gate-")),
        V19_GATE_POLL_SECONDS: "0", V19_GATE_WAIT_SECONDS: "30", GITHUB_SHA: SHA, GITHUB_REPOSITORY: "v19/visionxixlabs",
        GITHUB_REF: "refs/heads/main", GITHUB_ACTOR: "samir", GITHUB_SERVER_URL: "https://code.example.test", GITHUB_RUN_ID: "42", ...env,
      } as unknown as NodeJS.ProcessEnv,
    });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.stderr.on("data", (d: Buffer) => (out += d));
    child.on("close", (code: number | null) => resolve({ code: code ?? -1, out }));
  });
}

const created = (status = "pending") => ({ status: 201, body: { request: { id: "req_1", status } } });
const view = (request: Record<string, unknown>) => ({ status: 200, body: { request } });

describe("V19 gate for protected jobs", () => {
  it("waits for a person's approval and sends the exact commit and run", async () => {
    seen.length = 0;
    script = { create: created(), polls: [view({ status: "pending" }), view({ status: "approved", mayProceed: true, policyDecision: "require_approval" })] };
    const r = await run(["request", "production-db-migrate", "production", "Apply pending database migrations"]);
    expect(r.code, r.out).toBe(0);
    const post = JSON.parse(seen[0].body);
    expect(post).toMatchObject({ agentName: "production-db-migrate", actionKind: "deploy", environment: "production", target: `v19/visionxixlabs@${SHA}` });
    expect(post.summary).toContain("https://code.example.test/v19/visionxixlabs/actions/runs/42");
    expect(post.summary).toContain("started by samir");
    expect(seen[0].auth).toBe("Bearer test-key");
    expect(seen.filter((s) => s.method === "GET")).toHaveLength(2);
  });

  it("names the released commit when the job releases a different one", async () => {
    seen.length = 0;
    const released = "d".repeat(40);
    script = { create: created(), polls: [view({ status: "approved", mayProceed: true, policyDecision: "require_approval" })] };
    expect((await run(["request", "v19-self-release", "production", "Release"], { V19_GATE_COMMIT: released })).code).toBe(0);
    expect(JSON.parse(seen[0].body).target).toBe(`v19/visionxixlabs@${released}`);
    expect((await run(["request", "v19-self-release", "production", "Release"], { V19_GATE_COMMIT: "main" })).code).toBe(1);
  });

  it("refuses an approval that no person gave", async () => {
    script = { create: created(), polls: [view({ status: "approved", mayProceed: true, policyDecision: "allow" })] };
    const r = await run(["request", "auth-preflight", "production", "Read-only check"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("without a person");
  });

  it.each([
    ["rejected", view({ status: "rejected", reason: "not today" })],
    ["expired", view({ status: "expired" })],
  ])("stops when the request is %s", async (_label, reply) => {
    script = { create: created(), polls: [reply] };
    const r = await run(["request", "auth-preflight", "production", "Read-only check"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("did not approve");
  });

  it("stops at once when V19 refuses to show the decision", async () => {
    script = { create: created(), polls: [{ status: 403, body: { error: "missing_scope" } }] };
    const r = await run(["request", "auth-preflight", "production", "Read-only check"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("missing_scope");
  });

  it("stops when V19 refuses the request or the key is missing", async () => {
    script = { create: { status: 403, body: { error: "missing_scope" } }, polls: [] };
    expect((await run(["request", "auth-preflight", "production", "x"])).code).toBe(1);
    expect((await run(["request", "auth-preflight", "production", "x"], { V19_API_KEY: "" })).code).toBe(1);
  });

  it("validates its inputs before asking", async () => {
    seen.length = 0;
    expect((await run(["request", "Bad Name", "production", "x"])).code).toBe(1);
    expect((await run(["request", "job", "prod", "x"])).code).toBe(1);
    expect((await run(["request", "job", "production", ""])).code).toBe(1);
    expect((await run(["request", "job", "production", "x"], { GITHUB_SHA: "" })).code).toBe(1);
    expect((await run(["request", "job", "production", "x"], { V19_API_URL: "http://v19.example.test" })).code).toBe(1);
    expect(seen).toHaveLength(0);
  });

  it("reports the outcome against the same request", async () => {
    const temp = mkdtempSync(join(tmpdir(), "v19-gate-"));
    script = { create: created(), polls: [view({ status: "approved", mayProceed: true, policyDecision: "require_approval" })] };
    expect((await run(["request", "job", "production", "x"], { RUNNER_TEMP: temp })).code).toBe(0);
    seen.length = 0;
    script.polls = [{ status: 200, body: {} }];
    const r = await run(["outcome", "succeeded", "applied 2 migrations"], { RUNNER_TEMP: temp });
    expect(r.code).toBe(0);
    expect(seen[0]).toMatchObject({ method: "POST", url: "/api/v1/governance/requests/req_1/outcome" });
    expect(JSON.parse(seen[0].body)).toEqual({ outcome: "succeeded", detail: "applied 2 migrations" });
  });
});

describe("protected workflows", () => {
  const PROTECTED = ["production-db-migrate.yml", "auth-recovery-preflight.yml"];
  it.each(PROTECTED)("%s asks V19 first when the server has no environment reviewers", (file) => {
    const wf = parse(readFileSync(join(root, ".github/workflows", file), "utf8")) as { jobs: Record<string, { environment?: string; steps: Array<{ name?: string; if?: string; run?: string; env?: Record<string, string> }> }> };
    const job = Object.values(wf.jobs).find((j) => j.environment === "production");
    expect(job).toBeDefined();
    const steps = job!.steps;
    const gate = steps.findIndex((s) => (s.run ?? "").includes("scripts/v19-gate/gate.sh request"));
    expect(gate).toBeGreaterThan(0);
    expect(steps[gate].if).toBe("github.server_url != 'https://github.com'");
    expect(steps[gate].env?.V19_API_KEY).toBe("${{ secrets.V19_API_KEY }}");
    // No step that sees a production secret may run before the gate.
    const firstSecret = steps.findIndex((s) => JSON.stringify(s.env ?? {}).includes("secrets."));
    expect(firstSecret).toBe(gate);
    expect(steps.slice(gate + 1).some((s) => JSON.stringify(s.env ?? {}).includes("secrets."))).toBe(true);
  });
});

describe("V19-started production release", () => {
  it("asks V19 for a person before anything is built or promoted, only off github.com", () => {
    const wf = parse(readFileSync(join(root, ".github/workflows/v19-self-release.yml"), "utf8")) as { jobs: { release: { steps: Array<{ name?: string; uses?: string; if?: string; run?: string; env?: Record<string, string> }> } } };
    const steps = wf.jobs.release.steps;
    const gate = steps.findIndex((s) => (s.run ?? "").includes("scripts/v19-gate/gate.sh request v19-self-release production"));
    expect(gate).toBe(1);
    expect(steps[0].uses).toMatch(/^actions\/checkout@/);
    expect(steps[gate].if).toBe("inputs.environment == 'production' && github.server_url != 'https://github.com'");
    expect(steps[gate].env?.V19_GATE_COMMIT).toBe("${{ inputs.commit }}");
    expect(steps.slice(0, gate).some((s) => /vercel/i.test(s.run ?? ""))).toBe(false);
  });
});

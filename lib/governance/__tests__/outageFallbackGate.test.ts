// The V19 gate (scripts/v19-gate/gate.sh) when V19 itself can't be reached: with no fallback rule it fails
// closed as before; with a rule V19 signed for this repository and environment, the job goes ahead after the
// rule's wait as an emergency change and reports it once V19 answers. A V19 that answers is never an outage.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeRecordSigner } from "@/lib/integrations/forgejo/changeRecordSigning";
import { buildFallbackRuleText, signedFallbackRuleFile, verifyFallbackRule } from "../outageFallback";

const root = process.cwd();
const GATE = join(root, "scripts/v19-gate/gate.sh");
const SHA = "c".repeat(40);
const signer = changeRecordSigner("test-audit-signing-key-0123456789abcdef")!;
const other = changeRecordSigner("another-audit-signing-key-0123456789abcd")!;

function rule(over: Partial<{ repositories: string[]; environments: ("staging" | "production" | "development")[]; waitMinutes: number; validDays: number; now: Date }> = {}, by = signer) {
  const text = buildFallbackRuleText({ repositories: ["v19/visionxixlabs"], environments: ["production"], waitMinutes: 10, validDays: 30, ruleId: "ofr_" + "a".repeat(24), organizationId: "org_1", issuedBy: "owner@example.test", now: new Date(), ...over });
  return signedFallbackRuleFile(text, { alg: "Ed25519", keyId: by.keyId, publicKey: by.publicKey, value: by.sign(text) });
}

type Reply = { status: number; body: unknown } | "drop";
let replies: Reply[] = [];
let fallback: Reply = { status: 503, body: { error: "unavailable" } };
const seen: Array<{ method: string; url: string; body: string }> = [];
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", body });
      const reply = replies.shift() ?? fallback;
      if (reply === "drop") { res.socket?.destroy(); return; }
      res.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => { seen.length = 0; replies = []; fallback = { status: 503, body: { error: "unavailable" } }; });

/** A `date` that moves 3 minutes forward each time the gate reads the clock, so a 10-minute wait takes a few calls. */
function clockDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "v19-clock-"));
  const start = Math.floor(Date.now() / 1000);
  writeFileSync(join(dir, "date"), `#!/usr/bin/env bash
if [ "\${1:-}" = "+%s" ]; then n=$(cat "${dir}/n" 2>/dev/null || echo 0); echo $(( ${start} + n * 180 )); echo $(( n + 1 )) > "${dir}/n"; else exec /bin/date "$@"; fi
`);
  chmodSync(join(dir, "date"), 0o755);
  return dir;
}

function run(args: string[], env: Record<string, string> = {}, temp = mkdtempSync(join(tmpdir(), "v19-gate-"))): Promise<{ code: number; out: string; temp: string }> {
  const clock = clockDir();
  return new Promise((resolve) => {
    const child = spawn("bash", [GATE, ...args], {
      env: {
        PATH: `${clock}:${process.env.PATH ?? ""}`, V19_API_URL: base, V19_API_KEY: "test-key", RUNNER_TEMP: temp,
        V19_GATE_POLL_SECONDS: "0", V19_GATE_WAIT_SECONDS: "1200", V19_GATE_REPORT_RETRY_SECONDS: "0", V19_GATE_REPORT_TRIES: "2",
        GITHUB_SHA: SHA, GITHUB_REPOSITORY: "v19/visionxixlabs", GITHUB_REF: "refs/heads/main", GITHUB_ACTOR: "samir",
        GITHUB_SERVER_URL: "https://code.example.test", GITHUB_RUN_ID: "42", GITHUB_STEP_SUMMARY: join(temp, "summary.md"), ...env,
      } as unknown as NodeJS.ProcessEnv,
    });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.stderr.on("data", (d: Buffer) => (out += d));
    child.on("close", (code: number | null) => resolve({ code: code ?? -1, out, temp }));
  });
}

const withRule = (file = rule(), key = signer.publicKey) => ({ V19_OUTAGE_FALLBACK: file, V19_TRUSTED_KEY: key });
const REQUEST = ["request", "prod-deploy", "production", "Deploy the API"];

describe("V19 unreachable, no fallback rule", () => {
  it("fails closed at once when the request can't be sent", async () => {
    const r = await run(REQUEST);
    expect(r.code).toBe(1);
    expect(r.out).toContain("did not accept");
  });

  it("stops after 15 failed checks while waiting for a decision", async () => {
    replies = [{ status: 201, body: { request: { id: "req_1", status: "pending" } } }];
    const r = await run(REQUEST, { V19_GATE_WAIT_SECONDS: "100000" });
    expect(r.code).toBe(1);
    expect(r.out).toContain("15 checks in a row");
  });
});

describe("V19 unreachable, owner's fallback rule", () => {
  it("goes ahead after the rule's wait and records an emergency change", async () => {
    const r = await run(REQUEST, withRule());
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("EMERGENCY CHANGE");
    const record = JSON.parse(readFileSync(join(r.temp, "v19-gate/emergency.json"), "utf8"));
    expect(record).toMatchObject({ repository: "v19/visionxixlabs", environment: "production", job: "prod-deploy", commit: SHA, requestId: null, lastError: "HTTP 503" });
    expect(Date.parse(record.allowedAt) - Date.parse(record.unreachableSince)).toBeGreaterThanOrEqual(10 * 60_000);
    expect(readFileSync(join(r.temp, "summary.md"), "utf8")).toContain("Emergency change");
    // The record carries the signed rule exactly, so V19 can check it later.
    expect(verifyFallbackRule(record.rule, { trustedPublicKey: signer.publicKey, repository: "v19/visionxixlabs", environment: "production", now: new Date() }).usable).toBe(true);
  });

  it("counts a dropped connection as unreachable too", async () => {
    fallback = "drop";
    const r = await run(REQUEST, withRule());
    expect(r.code, r.out).toBe(0);
    expect(JSON.parse(readFileSync(join(r.temp, "v19-gate/emergency.json"), "utf8")).lastError).toBe("HTTP 000");
  });

  it("keeps the request id when V19 went down while the job was waiting", async () => {
    replies = [{ status: 201, body: { request: { id: "req_9", status: "pending" } } }];
    const r = await run(REQUEST, withRule());
    expect(r.code, r.out).toBe(0);
    expect(JSON.parse(readFileSync(join(r.temp, "v19-gate/emergency.json"), "utf8")).requestId).toBe("req_9");
  });

  it("restarts the wait whenever V19 answers again", async () => {
    // Down, then a pending answer (V19 is up: not an outage), then a rejection.
    replies = [{ status: 201, body: { request: { id: "req_2", status: "pending" } } }, { status: 503, body: {} }, { status: 200, body: { request: { status: "pending" } } }, { status: 200, body: { request: { status: "rejected", reason: "no" } } }];
    const r = await run(REQUEST, withRule());
    expect(r.code).toBe(1);
    expect(r.out).toContain("did not approve");
    expect(existsSync(join(r.temp, "v19-gate/emergency.json"))).toBe(false);
  });

  it("never treats a refusal or a pending decision as an outage", async () => {
    replies = [{ status: 403, body: { error: "missing_scope" } }];
    expect((await run(REQUEST, withRule())).code).toBe(1);
    replies = [{ status: 201, body: { request: { id: "req_3", status: "pending" } } }];
    fallback = { status: 200, body: { request: { status: "pending" } } };
    const r = await run(REQUEST, { ...withRule(), V19_GATE_WAIT_SECONDS: "600" });
    expect(r.code).toBe(1);
    expect(r.out).toContain("No decision in V19 in time");
    expect(existsSync(join(r.temp, "v19-gate/emergency.json"))).toBe(false);
  });

  it.each([
    ["no trusted key", { V19_OUTAGE_FALLBACK: rule() }, "V19_TRUSTED_KEY is not"],
    ["a rule not signed by the trusted key", withRule(rule({}, other)), "not signed by the key"],
    ["another repository", withRule(rule({ repositories: ["v19/other"] })), "does not cover v19/visionxixlabs"],
    ["another environment", withRule(rule({ environments: ["staging"] })), "does not cover production"],
    ["an expired rule", withRule(rule({ validDays: 1, now: new Date(Date.now() - 2 * 86_400_000) })), "expired"],
    ["a tampered rule", withRule(rule().replace('"waitMinutes\\":10', '"waitMinutes\\":5')), "does not verify"],
    ["garbage", withRule("not a rule"), "not a V19 signed"],
  ])("fails closed with %s", async (_label, env, message) => {
    const r = await run(REQUEST, env as Record<string, string>);
    expect(r.code).toBe(1);
    expect(r.out).toContain(message);
    expect(existsSync(join(r.temp, "v19-gate/emergency.json"))).toBe(false);
  });

  it("accepts the rule base64-encoded", async () => {
    const r = await run(REQUEST, withRule(Buffer.from(rule()).toString("base64")));
    expect(r.code, r.out).toBe(0);
  });

  it("reports the emergency change with the outcome once V19 answers", async () => {
    const first = await run(REQUEST, withRule());
    expect(first.code).toBe(0);
    seen.length = 0;
    replies = [{ status: 503, body: {} }, { status: 201, body: { ok: true, id: "req_e", flags: [] } }];
    const r = await run(["outcome", "succeeded", "deployed"], {}, first.temp);
    expect(r.code, r.out).toBe(0);
    expect(seen.map((s) => s.url)).toEqual(["/api/v1/governance/emergency-changes", "/api/v1/governance/emergency-changes"]);
    expect(JSON.parse(seen[1].body)).toMatchObject({ job: "prod-deploy", outcome: "succeeded", detail: "deployed" });
    expect(r.out).toContain("must review it");
  });

  it("keeps the record when V19 is still down, for report-emergency later", async () => {
    const first = await run(REQUEST, withRule());
    const r = await run(["outcome", "failed"], {}, first.temp);
    expect(r.code).toBe(0);
    expect(r.out).toContain("has not recorded this emergency change yet");
    replies = [{ status: 201, body: { ok: true, id: "req_e", flags: ["waited_less_than_rule"] } }];
    const again = await run(["report-emergency", "failed"], {}, first.temp);
    expect(again.code, again.out).toBe(0);
    expect(again.out).toContain("flagged: waited_less_than_rule");
  });
});

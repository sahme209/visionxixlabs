import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { canMove, cleanFacts, configPairs, desiredState, domainPointsAt, executionOutcome, hashToken, isStalledRollout, newEnrollmentToken, newServerCredential, parseAgentReport, redactLogTail, serverHealth, slotFor, tokenShapeOk, validateHostingTarget, type RolloutRow } from "../hostingKernel";
import { HOSTING_AGENT_SHA256, installCommand } from "../agentRelease";

const row = (id: string, slot: string, status: string, minute: number): RolloutRow => ({ id, slot, image: `ghcr.io/a/b@sha256:${"a".repeat(64)}`, commitSha: "c".repeat(40), port: 3000, healthPath: "/", domains: [], config: [["A", "1"]], status, createdAt: new Date(Date.UTC(2026, 11, 3, 12, minute)) });

describe("hosting kernel", () => {
  it("issues tokens of the expected shapes and hashes them", () => {
    const e = newEnrollmentToken(); const s = newServerCredential();
    expect(tokenShapeOk(e, "enrollment")).toBe(true);
    expect(tokenShapeOk(s, "server")).toBe(true);
    expect(tokenShapeOk(e, "server")).toBe(false);
    expect(hashToken(e)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(e)).not.toContain(e);
  });

  it("validates hosting targets", () => {
    const ok = validateHostingTarget({ repositoryFullName: "Acme/Web", imageRepository: "ghcr.io/acme/web", port: "3000", healthPath: "/api/status", domains: "staging.example.com, staging.example.com" });
    expect(ok).toEqual({ ok: true, value: { repositoryFullName: "acme/web", imageRepository: "ghcr.io/acme/web", port: 3000, healthPath: "/api/status", domains: ["staging.example.com"] } });
    expect(validateHostingTarget({ repositoryFullName: "acme/web", imageRepository: "ghcr.io/acme/web:latest", port: 3000 })).toEqual({ ok: false, error: "image_repository_invalid" });
    expect(validateHostingTarget({ repositoryFullName: "acme/web", imageRepository: "ghcr.io/acme/web", port: 70000 })).toEqual({ ok: false, error: "port_invalid" });
    expect(validateHostingTarget({ repositoryFullName: "acme/web", imageRepository: "ghcr.io/acme/web", port: 80, healthPath: "/../etc" })).toEqual({ ok: false, error: "health_path_invalid" });
    expect(validateHostingTarget({ repositoryFullName: "acme/web", imageRepository: "ghcr.io/acme/web", port: 80, domains: ["bad_domain"] })).toEqual({ ok: false, error: "domain_invalid" });
  });

  it("derives slot names", () => {
    expect(slotFor("sahme209/visionxixlabs", "server-staging")).toBe("visionxixlabs-server-staging");
    expect(slotFor("a/My_App", "Prod")).toBe("my-app-prod");
  });

  it("removes secrets from logs and keeps the end", () => {
    const text = ["DATABASE_URL=postgres://u:p@h/db", "Authorization: Bearer abc.def", "api_key=sk_live_1234567890abcdef", "token ghp_" + "x".repeat(30), "ok line"].join("\n");
    const out = redactLogTail(text);
    expect(out).not.toMatch(/u:p@h|abc\.def|sk_live_1234|ghp_x/);
    expect(out).toContain("ok line");
    expect(redactLogTail("x\n".repeat(10000)).length).toBeLessThanOrEqual(8000);
  });

  it("parses agent reports strictly", () => {
    expect(parseAgentReport({ rollouts: [{ rolloutId: "r1", status: "healthy" }], facts: { architecture: "arm64", evil: "x", memoryMb: 12000 } })).toEqual({ ok: true, facts: { architecture: "arm64", memoryMb: 12000 }, rollouts: [{ rolloutId: "r1", status: "healthy" }] });
    expect(parseAgentReport({ rollouts: [{ rolloutId: "r1", status: "superseded" }] })).toEqual({ ok: false, error: "invalid_report" });
    expect(parseAgentReport(null)).toEqual({ ok: false, error: "invalid_report" });
    expect(cleanFacts({ publicIp: "1.2.3.4; rm -rf" })).toEqual({});
  });

  it("only moves rollouts forward", () => {
    expect(canMove("pending", "pulling")).toBe(true);
    expect(canMove("starting", "healthy")).toBe(true);
    expect(canMove("healthy", "failed")).toBe(false);
    expect(canMove("starting", "pulling")).toBe(false);
    expect(executionOutcome("healthy")).toEqual({ status: "completed", conclusion: "success" });
    expect(executionOutcome("failed")).toEqual({ status: "completed", conclusion: "failure" });
    expect(executionOutcome("superseded")).toEqual({ status: "completed", conclusion: "cancelled" });
    // A cancelled rollout is terminal: a late report from an older agent can't move it on.
    expect(canMove("cancelled", "healthy")).toBe(false);
    expect(canMove("building", "cancelled")).toBe(true);
    expect(executionOutcome("cancelled")).toEqual({ status: "completed", conclusion: "cancelled" });
    expect(parseAgentReport({ rollouts: [{ rolloutId: "r1", status: "cancelled" }] })).toEqual({ ok: false, error: "invalid_report" });
  });

  it("never sends a cancelled rollout again: the previous version stays current", () => {
    const [web] = desiredState([row("old", "web", "healthy", 1), row("new", "web", "cancelled", 2)]);
    expect([web.current?.id, web.next, web.superseded]).toEqual(["old", null, []]);
  });

  it("works out what each slot should run and supersedes stale waiting rollouts", () => {
    const state = desiredState([row("old", "web", "healthy", 1), row("mid", "web", "pending", 2), row("new", "web", "pending", 3), row("x", "api", "failed", 1)]);
    expect(state.map((s) => [s.slot, s.current?.id ?? null, s.next?.id ?? null, s.superseded])).toEqual([["api", null, null, []], ["web", "old", "new", ["mid"]]]);
    // A waiting rollout older than what already runs never starts.
    const older = desiredState([row("stale", "web", "pending", 1), row("good", "web", "healthy", 2)]);
    expect(older[0]).toMatchObject({ next: null, superseded: ["stale"] });
  });

  it("keeps only safe config pairs", () => {
    expect(configPairs([["A", "1"], ["bad key", "x"], ["B", 2], "x"])).toEqual([["A", "1"]]);
  });

  it("explains DNS and server health", () => {
    expect(domainPointsAt(["1.2.3.4"], "1.2.3.4")).toBe("points_here");
    expect(domainPointsAt([], "1.2.3.4")).toBe("not_set");
    expect(domainPointsAt(["5.6.7.8"], "1.2.3.4")).toBe("points_elsewhere");
    expect(domainPointsAt(["1.2.3.4"], undefined)).toBe("unknown_server_ip");
    const now = new Date("2026-12-03T12:00:00Z");
    expect(serverHealth("active", new Date("2026-12-03T11:59:00Z"), now)).toBe("online");
    expect(serverHealth("active", new Date("2026-12-03T11:50:00Z"), now)).toBe("offline");
    expect(serverHealth("pending", null, now)).toBe("waiting_for_agent");
  });

  it("pins the agent the install command downloads", () => {
    const actual = createHash("sha256").update(readFileSync("deploy/hosting/agent.mjs")).digest("hex");
    expect(HOSTING_AGENT_SHA256).toBe(actual);
    expect(installCommand("v19he_" + "a".repeat(32), "https://visionxixlabs.com")).toContain(`--agent-sha256 ${actual}`);
    expect(installCommand("t", "https://staging.example.com")).toContain("--url https://staging.example.com");
  });
});

describe("isStalledRollout", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  it("closes a rollout in flight for over an hour on a server silent for 30 minutes or never seen", () => {
    expect(isStalledRollout({ status: "building", updatedAt: ago(61) }, ago(31), now)).toBe(true);
    expect(isStalledRollout({ status: "pending", updatedAt: ago(90) }, null, now)).toBe(true);
  });
  it("leaves a long build alone while its server keeps reporting", () => {
    expect(isStalledRollout({ status: "building", updatedAt: ago(240) }, ago(1), now)).toBe(false);
  });
  it("leaves recent and finished rollouts alone", () => {
    expect(isStalledRollout({ status: "starting", updatedAt: ago(30) }, null, now)).toBe(false);
    expect(isStalledRollout({ status: "healthy", updatedAt: ago(600) }, null, now)).toBe(false);
    expect(isStalledRollout({ status: "failed", updatedAt: ago(600) }, null, now)).toBe(false);
  });
});

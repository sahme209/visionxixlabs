// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@/lib/prismaClient";
const m = vi.hoisted(() => ({ auth: vi.fn(), findFirst: vi.fn(), create: vi.fn(), previous: vi.fn(), env: vi.fn(async (args: { where: { slug: string } }) => (args.where.slug === "no-such-env" ? null : { id: "env_1" })) }));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentCheck: { findFirst: m.findFirst }, deploymentCheckResult: { create: m.create, findFirst: m.previous }, environment: { findFirst: m.env } } }));
import { POST } from "../route";

const body = { checkKey: "health-probe", checkVersion: 2, stage: "verify", status: "passed", durationMs: 812, runUrl: "https://github.com/acme/app/actions/runs/1", idempotencyKey: "123-1-health-probe" };
const call = (b: unknown) => POST(new NextRequest("http://localhost/api/v1/checks/results", { method: "POST", body: JSON.stringify(b), headers: { authorization: "Bearer k" } }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, apiKeyId: "key1", organizationId: "org1", scopes: ["checks:report"], env: "live" }); m.findFirst.mockResolvedValue({ version: 3, stage: "verify" }); m.create.mockResolvedValue({}); });

describe("POST /api/v1/checks/results", () => {
  it("requires checks:report", async () => {
    m.auth.mockResolvedValueOnce({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "checks:report" });
    expect((await call(body)).status).toBe(403);
    expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "checks:report" }));
  });
  it("records the reported result with the reporting key and flags a stale check version", async () => {
    const r = await call(body);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ ok: true, recorded: true, currentVersion: 3, stale: true });
    expect(m.create).toHaveBeenCalledWith({ data: { organizationId: "org1", apiKeyId: "key1", ...body } });
  });
  it("refuses an unknown environment and a different result under a used idempotency key", async () => {
    expect((await call({ ...body, environmentSlug: "no-such-env" })).status).toBe(422);
    m.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" }));
    m.previous.mockResolvedValueOnce({ checkKey: body.checkKey, status: "failed", releaseRef: null, environmentSlug: null });
    const r = await call({ ...body, status: "passed" });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toBe("idempotency_key_conflict");
  });
  it("is idempotent on the run key and refuses unknown checks and bad payloads", async () => {
    m.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" }));
    expect(await (await call(body)).json()).toEqual({ ok: true, recorded: false, duplicate: true });
    m.findFirst.mockResolvedValueOnce(null);
    expect((await call(body)).status).toBe(404);
    expect((await call({ ...body, status: "skipped" })).status).toBe(422);
    expect((await call({ ...body, runUrl: "http://insecure.example.invalid" })).status).toBe(422);
    expect((await call({ ...body, extra: 1 })).status).toBe(422);
  });
  it("lets V19, not CI, fail a cost estimate whose increase is over the limit", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "cost_estimate", spec: { tool: "infracost", path: "infra", maxMonthlyIncreaseUsd: 100 } });
    m.previous.mockResolvedValue({ monthlyCostCents: 50_000 });
    const cost = { ...body, checkKey: "infra-cost", checkVersion: 1, stage: "validate", releaseRef: "abc123", monthlyCostUsd: 650.5 };
    const r = await call(cost);
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ recordedStatus: "failed", statusReason: "over_cost_limit", monthlyCostDeltaCents: 15_050 });
    expect(m.create.mock.calls[0][0].data).toMatchObject({ status: "failed", statusReason: "over_cost_limit", monthlyCostCents: 65_050 });
    expect(m.previous.mock.calls[0][0].where).toMatchObject({ organizationId: "org1", checkKey: "infra-cost", NOT: { releaseRef: "abc123" } });
  });
  it("records the first estimate as a passing baseline and refuses a cost on other check kinds", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "cost_estimate", spec: { tool: "infracost", path: "infra", maxMonthlyIncreaseUsd: 0 } });
    m.previous.mockResolvedValue(null);
    expect(await (await call({ ...body, checkKey: "infra-cost", checkVersion: 1, stage: "validate", monthlyCostUsd: 10 })).json()).toMatchObject({ recordedStatus: "passed", statusReason: null, monthlyCostDeltaCents: null });
    m.findFirst.mockResolvedValue({ version: 3, stage: "verify", kind: "smoke_test", spec: {} });
    expect((await call({ ...body, monthlyCostUsd: 10 })).status).toBe(422);
  });
  it("build-once artifact: the first digest for a release is the reference; a different digest in another environment fails", async () => {
    const a = `sha256:${"a".repeat(64)}`, b = `sha256:${"b".repeat(64)}`;
    m.findFirst.mockResolvedValue({ version: 1, stage: "deploy", kind: "artifact_digest", spec: { image: "ghcr.io/acme/web" } });
    const sha = "ABC123".padEnd(40, "0");
    const report = { ...body, checkKey: "web-image", checkVersion: 1, stage: "deploy", releaseRef: sha, environmentSlug: "staging", artifactDigest: a };
    m.previous.mockResolvedValue(null);
    expect(await (await call(report)).json()).toMatchObject({ recordedStatus: "passed", statusReason: null });
    expect(m.create.mock.calls[0][0].data).toMatchObject({ artifactDigest: a, status: "passed", environmentSlug: "staging", releaseRef: sha.toLowerCase() });
    m.previous.mockResolvedValue({ artifactDigest: a });
    expect(await (await call({ ...report, environmentSlug: "production", artifactDigest: b, idempotencyKey: "123-1-web-image-prod" })).json()).toMatchObject({ recordedStatus: "failed", statusReason: "digest_changed" });
    // One reference per release across every digest check: a second check key can't introduce other bytes.
    expect(m.previous.mock.calls.at(-1)?.[0].where).toEqual({ organizationId: "org1", releaseRef: sha.toLowerCase(), status: "passed", artifactDigest: { not: null } });
    expect((await call({ ...report, releaseRef: "main", idempotencyKey: "123-1-web-image-main" })).status).toBe(422);
  });
  it("build-once artifact with a required signer: V19 verifies the Sigstore attestation itself", async () => {
    const { readFileSync } = await import("node:fs");
    const bundle = JSON.parse(readFileSync(new URL("../../../../../../lib/releaseops/ecsReleaseV2/__tests__/fixtures/reusable-workflow-attestation.sigstore.json", import.meta.url), "utf8"));
    const signerWorkflow = "https://github.com/github/artifact-attestations-workflows/.github/workflows/attest.yml@09b495c3f12c7881b3cc17209a327792065c1a1d";
    const digest = "sha256:49a3aa6075e0f49f82843e74b5baa614ad2a588e6675612bf108a0a008c5ac25";
    // The fixture was built by a shared workflow for malancas/attest-demo at commit 95baf27….
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "artifact_digest", spec: { image: "ghcr.io/acme/web", signerWorkflow, sourceRepository: "https://github.com/malancas/attest-demo" } });
    m.previous.mockResolvedValue(null);
    const report = { ...body, checkKey: "web-image", checkVersion: 1, stage: "validate", releaseRef: "95baf27389e83e6a5c48f42e190d48d7abcea19e", artifactDigest: digest };
    expect(await (await call({ ...report, idempotencyKey: "sig-missing-1" })).json()).toMatchObject({ recordedStatus: "failed", statusReason: "signature_missing" });
    expect(await (await call({ ...report, attestationBundle: bundle, idempotencyKey: "sig-good-1" })).json()).toMatchObject({ recordedStatus: "passed", statusReason: null });
    expect(await (await call({ ...report, artifactDigest: `sha256:${"0".repeat(64)}`, attestationBundle: bundle, idempotencyKey: "sig-other-1" })).json()).toMatchObject({ recordedStatus: "failed", statusReason: "signature_subject_mismatch" });
    // An unverified digest is not stored, so it can't become the release's reference digest.
    expect(m.create.mock.calls[0][0].data).toMatchObject({ status: "failed", artifactDigest: null });
    // A genuine bundle replayed for another commit is refused.
    expect(await (await call({ ...report, releaseRef: "a".repeat(40), attestationBundle: bundle, idempotencyKey: "sig-replay-1" })).json()).toMatchObject({ recordedStatus: "failed", statusReason: "signature_invalid" });
    // A failed report with a digest doesn't keep the digest (no reference poisoning).
    await call({ ...report, status: "failed", idempotencyKey: "sig-failed-1" });
    expect(m.create.mock.calls.at(-1)![0].data).toMatchObject({ status: "failed", artifactDigest: null });
    // The bundle itself is never stored.
    expect(JSON.stringify(m.create.mock.calls.map((c) => c[0]))).not.toContain("dsseEnvelope");
  });

  it("build-once artifact: keeps a compact bill of materials with the digest", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "artifact_digest", spec: { image: "ghcr.io/acme/web" } });
    m.previous.mockResolvedValue(null);
    const report = { ...body, checkKey: "web-image", checkVersion: 1, stage: "validate", releaseRef: "b".repeat(40), artifactDigest: `sha256:${"c".repeat(64)}`, idempotencyKey: "sbom-1-web" };
    const spdx = { spdxVersion: "SPDX-2.3", packages: [{ name: "lodash", versionInfo: "4.17.21", externalRefs: [{ referenceType: "purl", referenceLocator: "pkg:npm/lodash@4.17.21" }], licenseConcluded: "MIT" }] };
    expect((await call({ ...report, sbom: spdx })).status).toBe(201);
    expect(m.create.mock.calls.at(-1)![0].data).toMatchObject({ detail: { sbom: [{ name: "lodash", version: "4.17.21", ecosystem: "npm" }] } });
    expect((await call({ ...report, idempotencyKey: "sbom-2-web", sbom: "not a bom" })).status).toBe(422);
    m.findFirst.mockResolvedValue({ version: 3, stage: "verify", kind: "smoke_test", spec: {} });
    expect((await call({ ...body, sbom: [] })).status).toBe(422);
  });

  it("build-once artifact: needs a release, refuses malformed digests, and a digest on other kinds", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "deploy", kind: "artifact_digest", spec: { image: "ghcr.io/acme/web" } });
    const report = { ...body, checkKey: "web-image", checkVersion: 1, stage: "deploy", artifactDigest: `sha256:${"a".repeat(64)}` };
    expect((await call(report)).status).toBe(422);
    expect((await call({ ...report, releaseRef: "abc", artifactDigest: "sha256:XYZ" })).status).toBe(422);
    m.findFirst.mockResolvedValue({ version: 3, stage: "verify", kind: "smoke_test", spec: {} });
    expect((await call({ ...body, artifactDigest: `sha256:${"a".repeat(64)}` })).status).toBe(422);
  });
  it("migration safety: V19 reads the SQL and fails unmarked destructive statements whatever CI reported", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "migration_safety", spec: { path: "prisma/migrations", dialect: "postgresql", blockLocking: false } });
    const report = { ...body, checkKey: "migrations", checkVersion: 1, stage: "validate", releaseRef: "abc", migrationFiles: [{ path: "prisma/migrations/2/migration.sql", sql: 'CREATE INDEX i ON "Old"(x);\nALTER TABLE "User" DROP COLUMN "email";' }] };
    const r = await (await call(report)).json();
    expect(r).toMatchObject({ recordedStatus: "failed", statusReason: "destructive_migration", migrations: { destructive: 1, locking: 1, allowed: 0 } });
    expect(r.findings.map((f: { rule: string; line: number }) => `${f.rule}@${f.line}`)).toEqual(["index_without_concurrently@1", "drop_column@2"]);
    const data = m.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: "failed", statusReason: "destructive_migration", detail: { files: 1, destructive: 1 } });
    expect(JSON.stringify(data)).not.toContain('"sql"');
  });
  it("migration safety: no migrations passes, a missing collection is an error, SQL on other kinds is refused", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "migration_safety", spec: { path: "db", dialect: "postgresql", blockLocking: true } });
    const report = { ...body, checkKey: "migrations", checkVersion: 1, stage: "validate", releaseRef: "abc" };
    expect(await (await call({ ...report, migrationFiles: [] })).json()).toMatchObject({ recordedStatus: "passed", statusReason: null });
    expect(await (await call({ ...report, migrationFiles: null })).json()).toMatchObject({ recordedStatus: "error", statusReason: "migrations_missing" });
    m.findFirst.mockResolvedValue({ version: 3, stage: "verify", kind: "smoke_test", spec: {} });
    expect((await call({ ...body, migrationFiles: [] })).status).toBe(422);
    expect((await call({ ...body, runUrl: `https://x.example/${"a".repeat(9000)}` })).status).toBe(422);
  });
  it("security scan: V19 fails a scan over its critical or high limit whatever CI reported", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "security_scan", spec: { tool: "Snyk", maxCritical: 0, maxHigh: 2 } });
    const scan = { ...body, checkKey: "snyk", checkVersion: 1, stage: "validate" };
    const over = await call({ ...scan, findings: { critical: 0, high: 3, medium: 9 } });
    expect(await over.json()).toMatchObject({ recordedStatus: "failed", statusReason: "over_findings_limit" });
    expect(m.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ status: "failed", statusReason: "over_findings_limit", detail: { findings: { critical: 0, high: 3, medium: 9 } } }) });
    const under = await call({ ...scan, idempotencyKey: "123-2-snyk", findings: { critical: 0, high: 2 } });
    expect(await under.json()).toMatchObject({ recordedStatus: "passed", statusReason: null });
    const noCounts = await call({ ...scan, idempotencyKey: "123-3-snyk", status: "failed" });
    expect(await noCounts.json()).toMatchObject({ recordedStatus: "failed", statusReason: null });
  });
  it("security scan: refuses counts on other kinds and malformed counts", async () => {
    expect((await call({ ...body, findings: { critical: 0, high: 0 } })).status).toBe(422);
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "security_scan", spec: { tool: "Snyk", maxCritical: 0, maxHigh: 0 } });
    expect((await call({ ...body, checkKey: "snyk", findings: { critical: -1, high: 0 } })).status).toBe(422);
    expect((await call({ ...body, checkKey: "snyk", findings: { critical: 0 } })).status).toBe(422);
  });
  it("security scan with SARIF: V19 reads the findings itself and keeps no snippets", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "security_scan", spec: { tool: "Trivy", maxCritical: 0, maxHigh: 0 } });
    const sarif = { version: "2.1.0", runs: [{ tool: { driver: { name: "Trivy", rules: [{ id: "CVE-1", properties: { "security-severity": "9.8" } }] } }, results: [{ ruleId: "CVE-1", message: { text: "openssl 3.0.1" }, locations: [{ physicalLocation: { artifactLocation: { uri: "package-lock.json" }, region: { startLine: 4, snippet: { text: "secret-ish" } } } }] }] }] };
    const scan = { ...body, checkKey: "trivy", checkVersion: 1, stage: "validate", status: "passed", releaseRef: "r2" };
    const r = await call({ ...scan, sarif });
    expect(r.status).toBe(201);
    const json = await r.json();
    expect(json).toMatchObject({ recordedStatus: "failed", statusReason: "over_findings_limit", sarif: { counted: { critical: 1 } } });
    const data = m.create.mock.calls.at(-1)![0].data;
    expect(data.detail.findings).toMatchObject({ critical: 1, high: 0 });
    expect(data.detail.sarif.fingerprints).toHaveLength(1);
    expect(JSON.stringify(data.detail)).not.toContain("secret-ish");
    expect(m.previous).not.toHaveBeenCalled();
  });
  it("security scan with SARIF and newOnly: only findings the last passing release didn't have count", async () => {
    const sarif = { version: "2.1.0", runs: [{ tool: { driver: { name: "Semgrep" } }, results: [{ ruleId: "sql-injection", level: "error", message: { text: "x" }, partialFingerprints: { primaryLocationLineHash: "abc" } }] }] };
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "security_scan", spec: { tool: "Semgrep", maxCritical: 0, maxHigh: 0, newOnly: true } });
    const scan = { ...body, checkKey: "semgrep", checkVersion: 1, stage: "validate", releaseRef: "r2" };
    m.previous.mockResolvedValueOnce(null);
    expect(await (await call({ ...scan, sarif })).json()).toMatchObject({ recordedStatus: "failed", sarif: { noBaseline: true } });
    const fp = m.create.mock.calls.at(-1)![0].data.detail.sarif.fingerprints[0];
    m.previous.mockResolvedValueOnce({ detail: { sarif: { fingerprints: [fp] } } });
    expect(await (await call({ ...scan, idempotencyKey: "123-2-semgrep", sarif })).json()).toMatchObject({ recordedStatus: "passed", sarif: { noBaseline: false, counted: { high: 0 } } });
    expect(m.previous).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ checkKey: "semgrep", status: "passed", NOT: { releaseRef: "r2" } }) }));
  });
  it("security scan with SARIF: refuses invalid logs, SARIF with counts, and SARIF on other kinds; allows a large log", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "security_scan", spec: { tool: "Trivy", maxCritical: 0, maxHigh: 0 } });
    const scan = { ...body, checkKey: "trivy", checkVersion: 1, stage: "validate" };
    expect((await call({ ...scan, sarif: { version: "1.0" } })).status).toBe(422);
    const ok = { version: "2.1.0", runs: [{ tool: { driver: { name: "Trivy" } }, results: [] }] };
    expect((await call({ ...scan, sarif: ok, findings: { critical: 0, high: 0 } })).status).toBe(422);
    const big = { ...ok, runs: [{ ...ok.runs[0], results: Array.from({ length: 2000 }, (_, i) => ({ ruleId: `r${i}`, level: "note", message: { text: "x".repeat(300) } })) }] };
    expect(await (await call({ ...scan, idempotencyKey: "123-9-trivy", sarif: big })).json()).toMatchObject({ recordedStatus: "passed" });
    m.findFirst.mockResolvedValue({ version: 3, stage: "verify", kind: "smoke_test", spec: {} });
    expect((await call({ ...body, sarif: ok })).status).toBe(422);
    // Only a SARIF log may go over the earlier 512 KB limit.
    expect((await call({ ...body, migrationFiles: [1, 2, 3].map((i) => ({ path: `m${i}.sql`, sql: "x".repeat(200_000) })) })).status).toBe(413);
  });
  it("code coverage: V19 applies the minimum and the allowed drop against the last passing release", async () => {
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "code_coverage", spec: { tool: "Vitest", minLinePercent: 80, maxDropPercent: 2 } });
    const cov = { ...body, checkKey: "coverage", checkVersion: 1, stage: "validate", releaseRef: "abc" };
    m.previous.mockResolvedValueOnce({ detail: { coverage: { linePercent: 86 } } });
    const dropped = await call({ ...cov, coverage: { linePercent: 83 } });
    expect(await dropped.json()).toMatchObject({ recordedStatus: "failed", statusReason: "coverage_dropped", coverageDropPercent: 3 });
    expect(m.previous).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ checkKey: "coverage", status: "passed", NOT: { releaseRef: "abc" } }) }));
    expect(m.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ status: "failed", statusReason: "coverage_dropped", detail: { coverage: { linePercent: 83 }, previousLinePercent: 86 } }) });
    m.previous.mockResolvedValueOnce(null);
    expect(await (await call({ ...cov, idempotencyKey: "123-2-coverage", coverage: { linePercent: 79.9 } })).json()).toMatchObject({ recordedStatus: "failed", statusReason: "below_minimum" });
    m.previous.mockResolvedValueOnce({ detail: { coverage: { linePercent: 85 } } });
    expect(await (await call({ ...cov, idempotencyKey: "123-3-coverage", coverage: { linePercent: 84, branchPercent: 70 } })).json()).toMatchObject({ recordedStatus: "passed", statusReason: null, coverageDropPercent: 1 });
    expect(await (await call({ ...cov, idempotencyKey: "123-4-coverage" })).json()).toMatchObject({ recordedStatus: "failed", statusReason: "coverage_missing" });
  });
  it("code coverage: refuses coverage on other kinds and out-of-range numbers", async () => {
    expect((await call({ ...body, coverage: { linePercent: 90 } })).status).toBe(422);
    m.findFirst.mockResolvedValue({ version: 1, stage: "validate", kind: "code_coverage", spec: { tool: "Vitest", minLinePercent: 80 } });
    expect((await call({ ...body, checkKey: "coverage", coverage: { linePercent: 101 } })).status).toBe(422);
    expect((await call({ ...body, checkKey: "coverage", coverage: { linePercent: 90, lines: 3 } })).status).toBe(422);
  });
});

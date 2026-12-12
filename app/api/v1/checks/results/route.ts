/**
 * POST /api/v1/checks/results
 *
 * Customer CI reports the result of one deployment check run. Evidence only: V19 did not run the
 * check and records exactly what was reported, with the API key that reported it. Idempotent per
 * workspace on `idempotencyKey`, so a retried CI step cannot record the same run twice.
 *
 * Auth: Bearer API key with the `checks:report` scope. Kept separate from agent governance keys so
 * an agent key cannot certify its own deployment checks. Records evidence only; grants no execution.
 */
import { verifyArtifactSignature } from "@/lib/supplyChain/artifactSignature";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { MAX_SBOM_COMPONENTS, normalizeSbom } from "@/lib/supplyChain/sbom";
import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/prismaClient";
import { CHECK_STAGES } from "@/lib/releaseops/deploymentChecks";
import { evaluateCostResult, toCents } from "@/lib/releaseops/costEstimate";
import { DIGEST_PATTERN, evaluateDigestResult } from "@/lib/releaseops/artifactDigest";
import { evaluateSecurityScan } from "@/lib/releaseops/securityScanResult";
import { SARIF_MAX_BYTES, evaluateSarifScan, parseAllowed, parseSarif, sarifSummary } from "@/lib/releaseops/sarifScan";
import { evaluateCoverage } from "@/lib/releaseops/coverageResult";
import { evaluateMigrationResult } from "@/lib/releaseops/migrationRisk";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

const resultSchema = z.object({
  checkKey: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  checkVersion: z.number().int().positive(),
  stage: z.enum(CHECK_STAGES),
  status: z.enum(["passed", "failed", "error"]),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
  runUrl: z.string().url().max(2000).refine((u) => u.startsWith("https://"), "https only").optional(),
  environmentSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional(),
  releaseRef: z.string().min(1).max(200).optional(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{8,200}$/),
  /** Cost estimate checks only: estimated monthly cost in US dollars. */
  monthlyCostUsd: z.number().finite().min(0).max(100_000_000).optional(),
  /** Build-once artifact checks only: the image digest this environment deployed (sha256:…). */
  artifactDigest: z.string().regex(DIGEST_PATTERN).optional(),
  /** Build-once checks with a required signer: the Sigstore bundle (DSSE attestation) for artifactDigest. Verified, not stored. */
  attestationBundle: z.record(z.string(), z.unknown()).optional(),
  /** Build-once checks: the build's components (compact list, SPDX JSON or CycloneDX JSON). V19 keeps name, version and ecosystem. */
  sbom: z.unknown().optional(),
  /** Migration safety checks only: the SQL files this release adds (null when CI could not collect them). V19 reads them; it does not store the SQL. */
  migrationFiles: z.array(z.object({ path: z.string().min(1).max(300), sql: z.string().max(200_000) }).strict()).max(50).nullable().optional(),
  /** Security scan checks only: finding counts by severity. V19 applies the check's critical and high limits itself. */
  findings: z.object({ critical: z.number().int().min(0).max(1_000_000), high: z.number().int().min(0).max(1_000_000), medium: z.number().int().min(0).max(1_000_000).optional(), low: z.number().int().min(0).max(1_000_000).optional() }).strict().optional(),
  /** Code coverage checks only: the coverage CI measured, in percent. V19 applies the check's minimum and allowed drop itself. */
  /** Security scan checks only: the scanner's SARIF 2.1.0 log. V19 reads the findings and applies the limits itself; it keeps rule, file, line and a fingerprint, never snippets. */
  sarif: z.unknown().optional(),
  coverage: z.object({ linePercent: z.number().finite().min(0).max(100), branchPercent: z.number().finite().min(0).max(100).optional() }).strict().optional(),
}).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"),
    sourceIp: clientIp(req) ?? null,
    requiredScope: "checks:report",
    correlationId: `v1_check_result_${Date.now().toString(36)}`,
    route: "POST /api/v1/checks/results",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
    return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
  }
  const text = await req.text();
  // A SARIF log may be up to 4 MB; everything else stays under the earlier limits (checked per kind below).
  if (text.length > SARIF_MAX_BYTES + 64 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let raw: unknown; try { raw = JSON.parse(text); } catch { return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: noStore }); }
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const r = parsed.data;
  try {
    const check = await prisma.deploymentCheck.findFirst({ where: { organizationId: auth.organizationId, key: r.checkKey }, select: { version: true, stage: true, kind: true, spec: true } });
    if (!check) return NextResponse.json({ ok: false, error: "check_not_found" }, { status: 404, headers: noStore });
    if (r.environmentSlug) {
      const env = await prisma.environment.findFirst({ where: { organizationId: auth.organizationId, slug: r.environmentSlug }, select: { id: true } });
      if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 422, headers: noStore });
    }
    const { monthlyCostUsd, artifactDigest, migrationFiles, findings, coverage, attestationBundle, sbom, sarif, ...reported } = r;
    if (sarif !== undefined && check.kind !== "security_scan") return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["sarif: only for security scan checks"] }, { status: 422, headers: noStore });
    if (sarif !== undefined && findings !== undefined) return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["sarif: send either sarif or findings, not both"] }, { status: 422, headers: noStore });
    if (sarif === undefined && text.length > 512 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
    if (sbom !== undefined && check.kind !== "artifact_digest") return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["sbom: only for build-once artifact checks"] }, { status: 422, headers: noStore });
    const sbomComponents = sbom === undefined ? null : normalizeSbom(sbom);
    if (sbom !== undefined && !sbomComponents) return NextResponse.json({ ok: false, error: "invalid_payload", issues: [`sbom: a list of { name, version, purl? }, an SPDX or a CycloneDX JSON document, at most ${MAX_SBOM_COMPONENTS} components`] }, { status: 422, headers: noStore });
    if (attestationBundle !== undefined && check.kind !== "artifact_digest") return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["attestationBundle: only for build-once artifact checks"] }, { status: 422, headers: noStore });
    if (migrationFiles !== undefined && check.kind !== "migration_safety") return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["migrationFiles: only for migration safety checks"] }, { status: 422, headers: noStore });
    if (check.kind !== "migration_safety" && sarif === undefined && text.length > (check.kind === "artifact_digest" ? 512 * 1024 : 8 * 1024)) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
    let recorded: { status: "passed" | "failed" | "error"; monthlyCostCents: number | null; statusReason: string | null; artifactDigest?: string | null; detail?: Prisma.InputJsonValue } = { status: r.status, monthlyCostCents: null, statusReason: null };
    let migrationSummary: { destructive: number; locking: number; allowed: number } | null = null;
    if (findings !== undefined && check.kind !== "security_scan") return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["findings: only for security scan checks"] }, { status: 422, headers: noStore });
    let sarifDetail: { summary: string; counted: Record<string, number>; newOnly: boolean; noBaseline: boolean; allowed: number; expiredAllowances: number; findings: unknown[] } | null = null;
    if (check.kind === "security_scan" && sarif !== undefined) {
      const sarifLog = parseSarif(sarif);
      if (!sarifLog.ok) return NextResponse.json({ ok: false, error: "invalid_payload", issues: [`sarif: ${sarifLog.detail}`] }, { status: 422, headers: noStore });
      const spec = check.spec as { maxCritical?: unknown; maxHigh?: unknown; newOnly?: unknown; allowed?: unknown } | null;
      const newOnly = spec?.newOnly === true;
      // The baseline is the latest passing SARIF result of this check on a different release, so a rerun of the same commit can't move it.
      const previous = newOnly ? await prisma.deploymentCheckResult.findFirst({ where: { organizationId: auth.organizationId, checkKey: r.checkKey, status: "passed", NOT: { releaseRef: r.releaseRef ?? "" } }, orderBy: { reportedAt: "desc" }, select: { detail: true } }) : null;
      const priorFingerprints = (previous?.detail as { sarif?: { fingerprints?: unknown } } | null)?.sarif?.fingerprints;
      const baselineFingerprints = Array.isArray(priorFingerprints) ? priorFingerprints.filter((f): f is string => typeof f === "string") : null;
      const limits = { maxCritical: Number(spec?.maxCritical ?? 0), maxHigh: Number(spec?.maxHigh ?? 0) };
      const decision = evaluateSarifScan({ reportedStatus: r.status, parsed: sarifLog, ...limits, newOnly, baselineFingerprints, allowed: parseAllowed(Array.isArray(spec?.allowed) ? spec.allowed.filter((a): a is string => typeof a === "string") : []), now: new Date() });
      sarifDetail = { summary: sarifSummary(decision, limits), counted: decision.counted, newOnly: decision.newOnly, noBaseline: decision.noBaseline, allowed: decision.allowed, expiredAllowances: decision.expiredAllowances, findings: decision.findings };
      recorded = { status: decision.status, monthlyCostCents: null, statusReason: decision.reason, detail: { findings: decision.total, sarif: { tools: sarifLog.tools, truncated: sarifLog.truncated, ...sarifDetail, fingerprints: decision.fingerprints } } as unknown as Prisma.InputJsonValue };
    } else if (check.kind === "security_scan") {
      const spec = check.spec as { maxCritical?: unknown; maxHigh?: unknown } | null;
      const decision = evaluateSecurityScan({ reportedStatus: r.status, findings: findings ?? null, maxCritical: Number(spec?.maxCritical ?? 0), maxHigh: Number(spec?.maxHigh ?? 0) });
      recorded = { status: decision.status, monthlyCostCents: null, statusReason: decision.reason, ...(findings ? { detail: { findings } as unknown as Prisma.InputJsonValue } : {}) };
    }
    let coverageDrop: number | null = null;
    if (coverage !== undefined && check.kind !== "code_coverage") return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["coverage: only for code coverage checks"] }, { status: 422, headers: noStore });
    if (check.kind === "code_coverage") {
      // The baseline is the latest passing coverage for this check on a different release, so a rerun of the same commit can't move it.
      const spec = check.spec as { minLinePercent?: unknown; maxDropPercent?: unknown } | null;
      const previous = coverage ? await prisma.deploymentCheckResult.findFirst({ where: { organizationId: auth.organizationId, checkKey: r.checkKey, status: "passed", NOT: { releaseRef: r.releaseRef ?? "" } }, orderBy: { reportedAt: "desc" }, select: { detail: true } }) : null;
      const prior = Number((previous?.detail as { coverage?: { linePercent?: unknown } } | null)?.coverage?.linePercent);
      const previousLinePercent = previous && Number.isFinite(prior) ? prior : null;
      const maxDrop = Number(spec?.maxDropPercent);
      const decision = evaluateCoverage({ reportedStatus: r.status, coverage: coverage ?? null, minLinePercent: Number(spec?.minLinePercent ?? 100), maxDropPercent: spec?.maxDropPercent === undefined || !Number.isFinite(maxDrop) ? null : maxDrop, previousLinePercent });
      coverageDrop = decision.dropPercent;
      recorded = { status: decision.status, monthlyCostCents: null, statusReason: decision.reason, ...(coverage ? { detail: { coverage, previousLinePercent } as unknown as Prisma.InputJsonValue } : {}) };
    }
    if (check.kind === "migration_safety") {
      const spec = check.spec as { dialect?: unknown; blockLocking?: unknown } | null;
      const decision = evaluateMigrationResult({ reportedStatus: r.status, files: migrationFiles ?? null, dialect: spec?.dialect === "mysql" ? "mysql" : "postgresql", blockLocking: spec?.blockLocking === true });
      migrationSummary = { destructive: decision.findings.filter((f) => f.severity === "destructive" && !f.allowed).length, locking: decision.findings.filter((f) => f.severity === "locking").length, allowed: decision.findings.filter((f) => f.allowed).length };
      recorded = { status: decision.status, monthlyCostCents: null, statusReason: decision.reason, detail: { files: (migrationFiles ?? []).length, ...migrationSummary, findings: decision.findings.slice(0, 50) } as unknown as Prisma.InputJsonValue };
    }
    let deltaCents: number | null = null;
    if (check.kind === "cost_estimate") {
      // V19 compares with the latest estimate for a different commit; CI's own verdict cannot pass a change over the limit.
      const costCents = monthlyCostUsd === undefined ? null : toCents(monthlyCostUsd);
      const previous = await prisma.deploymentCheckResult.findFirst({ where: { organizationId: auth.organizationId, checkKey: r.checkKey, monthlyCostCents: { not: null }, NOT: { releaseRef: r.releaseRef ?? "" } }, orderBy: { reportedAt: "desc" }, select: { monthlyCostCents: true } });
      const limit = Number((check.spec as { maxMonthlyIncreaseUsd?: unknown } | null)?.maxMonthlyIncreaseUsd);
      const decision = evaluateCostResult({ reportedStatus: r.status, costCents, previousCents: previous?.monthlyCostCents ?? null, maxMonthlyIncreaseUsd: Number.isFinite(limit) ? limit : 0 });
      recorded = { status: decision.status, monthlyCostCents: costCents, statusReason: decision.reason };
      deltaCents = decision.deltaCents;
    } else if (monthlyCostUsd !== undefined) {
      return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["monthlyCostUsd: only for cost estimate checks"] }, { status: 422, headers: noStore });
    }
    if (check.kind === "artifact_digest") {
      // The first digest reported for this release (any environment) is the reference; V19 decides, not CI.
      // The release is the full commit SHA, so every digest check and every deploy talks about the same thing.
      if (!r.releaseRef || !/^[0-9a-fA-F]{40}$/.test(r.releaseRef)) return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["releaseRef: build-once artifact checks need the full 40-character commit SHA"] }, { status: 422, headers: noStore });
      reported.releaseRef = r.releaseRef.toLowerCase();
      // One reference per release across ALL digest checks, so a second check key can't introduce other bytes.
      // Only passing results count, so a failed or error report can't poison the release.
      const reference = await prisma.deploymentCheckResult.findFirst({ where: { organizationId: auth.organizationId, releaseRef: reported.releaseRef, status: "passed", artifactDigest: { not: null } }, orderBy: { reportedAt: "asc" }, select: { artifactDigest: true } });
      const decision = evaluateDigestResult({ reportedStatus: r.status, digest: artifactDigest ?? null, referenceDigest: reference?.artifactDigest ?? null });
      recorded = { status: decision.status, monthlyCostCents: null, statusReason: decision.reason, artifactDigest: artifactDigest ?? null };
      // A required signer: the digest must carry a Sigstore attestation by exactly that workflow, built
      // from this commit of the expected repository (so a genuine bundle can't be replayed elsewhere).
      const spec = check.spec as { signerWorkflow?: unknown; sourceRepository?: unknown } | null;
      const signerWorkflow = typeof spec?.signerWorkflow === "string" ? spec.signerWorkflow : null;
      let signatureDetail: Record<string, string> | null = null;
      if (signerWorkflow && artifactDigest) {
        if (recorded.status !== "passed") {
          // Not verified, so not kept: it must never become (or block) the release's reference digest.
          recorded = { ...recorded, artifactDigest: null };
        } else {
          const signature = await verifyArtifactSignature({ bundle: attestationBundle, digest: artifactDigest, signerWorkflow, sourceCommit: reported.releaseRef, ...(typeof spec?.sourceRepository === "string" ? { sourceRepository: spec.sourceRepository } : {}) });
          if (signature.ok) signatureDetail = { signer: signature.signer, sourceRepository: signature.sourceRepository, sourceCommit: signature.sourceCommit, predicateType: signature.predicateType };
          else {
            recorded = { ...recorded, status: signature.reason === "signature_unavailable" ? "error" : "failed", statusReason: signature.reason, artifactDigest: null };
            await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: auth.organizationId, kind: "check.signature_refused", subjectKind: "deployment_check", subjectId: r.checkKey, summary: `Refused build ${artifactDigest} for ${reported.releaseRef}: ${signature.reason}`, outcome: "error" }).catch(() => undefined);
          }
        }
      }
      // A bill of materials is kept only with a digest that was kept (and verified, when a signer is required).
      const detail = { ...(signatureDetail ? { signature: signatureDetail } : {}), ...(sbomComponents && recorded.artifactDigest ? { sbom: sbomComponents } : {}) };
      if (Object.keys(detail).length) recorded = { ...recorded, detail: detail as unknown as Prisma.InputJsonValue };
    } else if (artifactDigest !== undefined) {
      return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["artifactDigest: only for build-once artifact checks"] }, { status: 422, headers: noStore });
    }
    try {
      // The check's configured stage is authoritative; CI can't move a result into a different stage.
      await prisma.deploymentCheckResult.create({ data: { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, ...reported, stage: check.stage, ...(check.kind === "cost_estimate" || check.kind === "artifact_digest" || check.kind === "migration_safety" || check.kind === "security_scan" || check.kind === "code_coverage" ? recorded : {}) } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        // Same idempotency key: a retry is fine, but a different result under the same key is a CI bug.
        const prior = await prisma.deploymentCheckResult.findFirst({ where: { organizationId: auth.organizationId, idempotencyKey: r.idempotencyKey }, select: { checkKey: true, status: true, releaseRef: true, environmentSlug: true } });
        if (prior && (prior.checkKey !== r.checkKey || prior.status !== recorded.status || (prior.releaseRef ?? null) !== (r.releaseRef ?? null) || (prior.environmentSlug ?? null) !== (r.environmentSlug ?? null))) {
          return NextResponse.json({ ok: false, error: "idempotency_key_conflict" }, { status: 409, headers: noStore });
        }
        return NextResponse.json({ ok: true, recorded: false, duplicate: true }, { headers: noStore });
      }
      throw err;
    }
    return NextResponse.json({ ok: true, recorded: true, currentVersion: check.version, stale: r.checkVersion !== check.version, ...(check.kind === "cost_estimate" ? { recordedStatus: recorded.status, statusReason: recorded.statusReason, monthlyCostDeltaCents: deltaCents } : {}), ...(check.kind === "artifact_digest" ? { recordedStatus: recorded.status, statusReason: recorded.statusReason } : {}), ...(check.kind === "security_scan" ? { recordedStatus: recorded.status, statusReason: recorded.statusReason, ...(sarifDetail ? { sarif: sarifDetail } : {}) } : {}), ...(check.kind === "code_coverage" ? { recordedStatus: recorded.status, statusReason: recorded.statusReason, coverageDropPercent: coverageDrop } : {}), ...(check.kind === "migration_safety" ? { recordedStatus: recorded.status, statusReason: recorded.statusReason, migrations: migrationSummary, findings: (recorded.detail as { findings: unknown[] }).findings } : {}) }, { status: 201, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "results_unavailable" }, { status: 503, headers: noStore });
  }
}

/**
 * Release evidence pack (parity item: exportable release evidence; version 2 adds artifact digests,
 * SBOM/provenance/signing checks, one merged timeline and the audit seal that covers the events). For ONE repository commit, gathers
 * what V19 recorded: every deployment of that commit (environment, who, when, policy, configuration
 * fingerprint, outcome), every deployment check result CI reported for it, every deploy approval
 * request for it (requester, approvers, which deployment used it) and audit events on those deployments. The builder is pure and deterministic (sorted keys and arrays) so the SHA-256 digest of
 * the same records is always the same; an auditor can recompute it from the JSON. Configuration values
 * are NOT included, only their fingerprint. Absent evidence is listed as a gap, never invented.
 *
 * The digest is signed by V19's published OIDC key (see evidencePackSigning.ts), so an auditor can check
 * the pack came from V19 and was not edited, with nothing but the pack and the public key set.
 */
import { createHash } from "node:crypto";

export const EVIDENCE_PACK_FORMAT = "v19.release-evidence/v2";

export interface PackDeployment {
  id: string; environment: string; environmentTier: string | null; sourceRef: string | null; triggeredByUserId: string;
  source: string; status: string; conclusion: string | null; rollbackStatus: string; branchPolicyId: string | null;
  pullRequestUrl: string | null; workflowUrl: string | null; configDigest: string | null; createdAt: string; completedAt: string | null;
  /** Change ticket the deploy was made under, when the environment required one. */
  changeTicket?: string | null;
  /** Exact image digest deployed (sha256:…), when the deploy pinned one. */
  artifactDigest?: string | null;
}
/** A change ticket state recorded by the customer's Jira or ServiceNow, for tickets these deploys named. */
export interface PackChangeTicketRecord { provider: string; ticketKey: string; state: string; environment: string | null; commitSha: string | null; approvedBy: string | null; ticketUrl: string | null; windowStart: string | null; windowEnd: string | null; recordedAt: string; sourceUpdatedAt?: string | null; recordedByApiKey?: string | null }
export interface PackCheckResult { checkKey: string; checkVersion: number; stage: string; status: string; environment: string | null; runUrl: string | null; reportedAt: string; artifactDigest?: string | null; statusReason?: string | null }
/** One artifact digest V19 saw for this commit, and where it was recorded. */
export interface PackArtifact { digest: string; environment: string | null; recordedBy: "deployment" | "check"; ref: string; at: string }
/** The latest tamper-evident audit seal at export time, and how many of the pack's audit events it covers. */
export interface PackAuditIntegrity {
  latestSeal: { sequence: number; sealHash: string; sealedThrough: string; signed: boolean; signatureKeyId: string | null } | null;
  eventsCoveredBySeal: number; eventsNotYetSealed: number;
}
export interface PackTimelineEntry { at: string; kind: string; summary: string; ref: string }
/** A deploy approval request for this commit: who asked, who approved, and which deployment used it. */
export interface PackApproval {
  id: string; environment: string; requestedBy: string; requestedByEmail?: string | null; reason: string; requiredApprovals: number;
  /** Who could approve: the approver group's name, or "Owners and admins". */
  approvers?: string;
  approvals: Array<{ userId: string; at: string; note?: string; email?: string | null }>; status: string; decidedNote: string | null;
  createdAt: string; usedAt: string | null; usedByExecutionId: string | null;
}
export interface PackAuditEvent { kind: string; subjectId: string; outcome: string; summary: string; actorUserId: string | null; createdAt: string }
export interface ReleaseEvidencePackInput {
  organizationId: string; repositoryFullName: string; commitSha: string; generatedAt: string;
  deployments: PackDeployment[]; checkResults: PackCheckResult[]; auditEvents: PackAuditEvent[];
  approvals?: PackApproval[];
  changeTickets?: PackChangeTicketRecord[];
  auditIntegrity?: PackAuditIntegrity;
}
export interface ReleaseEvidencePack {
  format: typeof EVIDENCE_PACK_FORMAT;
  subject: { organizationId: string; repositoryFullName: string; commitSha: string };
  generatedAt: string;
  summary: { deployments: number; successfulDeployments: number; environmentsReached: string[]; checksPassed: number; checksFailed: number; auditEvents: number; approvals: number; artifactDigests: number; supplyChainChecks: number };
  gaps: string[];
  deployments: PackDeployment[]; checkResults: PackCheckResult[]; auditEvents: PackAuditEvent[]; approvals: PackApproval[]; changeTickets: PackChangeTicketRecord[];
  /** Image digests recorded for this commit by deployments and by build-once artifact checks. */
  artifacts: PackArtifact[];
  /** CI checks that report SBOM, provenance, signing, attestation or vulnerability-scan results. */
  supplyChain: PackCheckResult[];
  /** Everything above in one chronological list. */
  timeline: PackTimelineEntry[];
  auditIntegrity: PackAuditIntegrity | null;
}

/** Check keys that report supply-chain evidence (SBOM, provenance, signatures, attestations, scans). */
export const SUPPLY_CHAIN_CHECK = /sbom|provenance|slsa|attest|signature|signed|(^|[-_.:])sign([-_.:]|$)|cosign|sigstore|digest|vuln|scan|cve|trivy|grype|snyk/i;
const PROVENANCE_CHECK = /provenance|slsa|attest|signature|signed|(^|[-_.:])sign([-_.:]|$)|cosign|sigstore/i;

export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (typeof value === "object") return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalize((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}

/** SHA-256 of the pack as parsed from the file, without generatedAt and the fields added after it was hashed. */
export function evidenceDigest(parsedPack: Record<string, unknown>): string {
  const { digest: _d, signature: _s, verification: _v, ...rest } = parsedPack;
  return createHash("sha256").update(canonicalize({ ...rest, generatedAt: null })).digest("hex");
}

export const EVIDENCE_DIGEST_COVERS = "the pack without generatedAt, digest, signature and verification, as canonical JSON (keys sorted)";

/** The downloadable JSON: the pack, its digest, and (when V19 could sign it) the signature and how to check both. */
export function evidenceBody(pack: ReleaseEvidencePack, digest: string, extra: { signature?: unknown; verification?: unknown } = {}): string {
  return `${JSON.stringify({ ...pack, digest: { algorithm: "sha256", covers: EVIDENCE_DIGEST_COVERS, value: digest }, ...(extra.signature ? { signature: extra.signature } : {}), ...(extra.verification ? { verification: extra.verification } : {}) }, null, 2)}\n`;
}

const by = <T>(key: (x: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);

export function buildReleaseEvidencePack(input: ReleaseEvidencePackInput): { pack: ReleaseEvidencePack; digest: string; body: string } {
  const deployments = [...input.deployments].sort(by((d) => `${d.createdAt}\u0000${d.id}`));
  const checkResults = [...input.checkResults].sort(by((c) => `${c.reportedAt}\u0000${c.checkKey}\u0000${c.stage}`));
  const auditEvents = [...input.auditEvents].sort(by((e) => `${e.createdAt}\u0000${e.subjectId}\u0000${e.kind}`));
  const approvals = [...(input.approvals ?? [])].map((a) => ({ ...a, approvals: [...a.approvals].sort(by((x) => `${x.at}\u0000${x.userId}`)) })).sort(by((a) => `${a.createdAt}\u0000${a.id}`));
  const changeTickets = [...(input.changeTickets ?? [])].sort(by((t) => `${t.recordedAt}\u0000${t.ticketKey}`));
  const artifacts = collectArtifacts(deployments, checkResults);
  const supplyChain = checkResults.filter((c) => SUPPLY_CHAIN_CHECK.test(c.checkKey));
  const timeline = buildTimeline(deployments, checkResults, auditEvents, approvals, changeTickets);
  const auditIntegrity = input.auditIntegrity ?? null;
  const successful = deployments.filter((d) => d.status === "completed" && d.conclusion === "success");
  const gaps: string[] = [];
  if (deployments.length === 0) gaps.push("No deployment of this commit is recorded in V19.");
  if (checkResults.length === 0) gaps.push("No deployment check results were reported by CI for this commit.");
  if (deployments.some((d) => !d.configDigest)) gaps.push("Some deployments have no recorded configuration fingerprint (dispatched before fingerprints were recorded).");
  if (deployments.some((d) => d.status !== "completed")) gaps.push("Some deployments have no confirmed final outcome yet.");
  if (deployments.some((d) => d.environmentTier === "prod") && !deployments.some((d) => d.environmentTier === "prod" && (d.branchPolicyId || d.pullRequestUrl))) gaps.push("No production deployment records a branch policy or reviewed pull request.");
  const used = new Set(approvals.map((a) => a.usedByExecutionId).filter(Boolean));
  if (deployments.some((d) => d.environmentTier === "prod" && !used.has(d.id))) gaps.push("Some production deployments used no recorded deploy approval (the environment may not require one, or it was an emergency bypass).");
  if (deployments.length > 0 && artifacts.length === 0) gaps.push("No artifact digest is recorded for this commit (deploys did not pin an image digest and no build-once artifact check reported one).");
  if (deployments.length > 0 && !supplyChain.some((c) => /sbom/i.test(c.checkKey))) gaps.push("No SBOM check result was reported by CI for this commit.");
  if (deployments.length > 0 && !supplyChain.some((c) => PROVENANCE_CHECK.test(c.checkKey))) gaps.push("No provenance, attestation or signature check result was reported by CI for this commit.");
  if (auditIntegrity && !auditIntegrity.latestSeal && auditEvents.length > 0) gaps.push("The workspace audit log has not been sealed yet, so these audit events are not covered by a tamper-evident seal.");
  else if (auditIntegrity && auditIntegrity.eventsNotYetSealed > 0) gaps.push(`${auditIntegrity.eventsNotYetSealed} of these audit events are newer than the latest audit seal; they will be covered by the next seal.`);
  const pack: ReleaseEvidencePack = {
    format: EVIDENCE_PACK_FORMAT,
    subject: { organizationId: input.organizationId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha.toLowerCase() },
    generatedAt: input.generatedAt,
    summary: {
      deployments: deployments.length,
      successfulDeployments: successful.length,
      environmentsReached: [...new Set(successful.map((d) => d.environment))].sort(),
      checksPassed: checkResults.filter((c) => c.status === "passed").length,
      checksFailed: checkResults.filter((c) => c.status !== "passed").length,
      auditEvents: auditEvents.length,
      approvals: approvals.length,
      artifactDigests: new Set(artifacts.map((a) => a.digest)).size,
      supplyChainChecks: supplyChain.length,
    },
    gaps, deployments, checkResults, auditEvents, approvals, changeTickets, artifacts, supplyChain, timeline, auditIntegrity,
  };
  // The digest covers the evidence, not the generation time, so re-exporting the same records matches.
  // Hashed after a JSON round trip, so the digest is exactly what an auditor recomputes from the file.
  const digest = evidenceDigest(JSON.parse(JSON.stringify(pack)));
  return { pack, digest, body: evidenceBody(pack, digest) };
}

function collectArtifacts(deployments: readonly PackDeployment[], checks: readonly PackCheckResult[]): PackArtifact[] {
  const out: PackArtifact[] = [];
  for (const d of deployments) if (d.artifactDigest) out.push({ digest: d.artifactDigest, environment: d.environment, recordedBy: "deployment", ref: d.id, at: d.createdAt });
  for (const c of checks) if (c.artifactDigest) out.push({ digest: c.artifactDigest, environment: c.environment, recordedBy: "check", ref: `${c.checkKey}@${c.stage}`, at: c.reportedAt });
  return out.sort(by((a) => `${a.at}\u0000${a.ref}\u0000${a.digest}`));
}

function buildTimeline(deployments: readonly PackDeployment[], checks: readonly PackCheckResult[], events: readonly PackAuditEvent[], approvals: readonly PackApproval[], tickets: readonly PackChangeTicketRecord[]): PackTimelineEntry[] {
  const t: PackTimelineEntry[] = [];
  for (const a of approvals) {
    t.push({ at: a.createdAt, kind: "approval.requested", summary: `Deploy approval requested for ${a.environment} by ${a.requestedByEmail ?? a.requestedBy} (${a.requiredApprovals} needed)`, ref: a.id });
    for (const x of a.approvals) t.push({ at: x.at, kind: "approval.granted", summary: `Approved by ${x.email ?? x.userId} for ${a.environment}`, ref: a.id });
    if (a.usedAt) t.push({ at: a.usedAt, kind: "approval.used", summary: `Approval used by deployment ${a.usedByExecutionId ?? "(unknown)"}`, ref: a.id });
  }
  for (const k of tickets) t.push({ at: k.recordedAt, kind: "change_ticket.recorded", summary: `${k.provider} ${k.ticketKey} recorded as ${k.state}${k.approvedBy ? `, approved by ${k.approvedBy}` : ""}`, ref: k.ticketKey });
  for (const d of deployments) {
    t.push({ at: d.createdAt, kind: "deployment.started", summary: `Deployment to ${d.environment} started (${d.source})${d.artifactDigest ? ` with ${d.artifactDigest}` : ""}`, ref: d.id });
    if (d.completedAt) t.push({ at: d.completedAt, kind: "deployment.finished", summary: `Deployment to ${d.environment} finished: ${d.conclusion ?? d.status}`, ref: d.id });
  }
  for (const c of checks) t.push({ at: c.reportedAt, kind: "check.reported", summary: `${c.checkKey} v${c.checkVersion} (${c.stage}${c.environment ? `, ${c.environment}` : ""}): ${c.status}`, ref: c.checkKey });
  for (const e of events) t.push({ at: e.createdAt, kind: `audit.${e.kind}`, summary: e.summary, ref: e.subjectId });
  return t.sort(by((x) => `${x.at}\u0000${x.kind}\u0000${x.ref}`));
}

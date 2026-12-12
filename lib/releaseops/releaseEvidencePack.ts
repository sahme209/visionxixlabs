/**
 * Release evidence pack (parity item: exportable release evidence; version 2 adds artifact digests,
 * SBOM/provenance/signing checks, one merged timeline and the audit seal that covers the events; version 3
 * adds the looks people and the Agent took at the release running in the desktop preview window, with the
 * SHA-256 of every picture kept, so the pictures in the zip are covered by the signed digest; later additions in the same
 * version: V19 Reach records and what the production guard decided for the commit on guarded production environments). For ONE repository commit, gathers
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
import { buildReleaseServices, releaseServiceGaps, runnerTestLine, type ReleaseServices, type ReleaseServicesInput } from "./releaseServices";
import { comparisonsForTimeline, metricComparisonLine, normalizeWatchVerification, watchActionText, watchVerificationGaps, type WatchVerification } from "./watchVerification";

import { slotEvidenceGaps, type PackSlotRecord } from "@/lib/deployCalendar/slotEvidence";
export const EVIDENCE_PACK_FORMAT = "v19.release-evidence/v3";

export interface PackDeployment {
  id: string; environment: string; environmentTier: string | null; sourceRef: string | null; triggeredByUserId: string;
  source: string; status: string; conclusion: string | null; rollbackStatus: string; branchPolicyId: string | null;
  pullRequestUrl: string | null; workflowUrl: string | null; configDigest: string | null; createdAt: string; completedAt: string | null;
  /** Change ticket the deploy was made under, when the environment required one. */
  changeTicket?: string | null;
  /** Exact image digest deployed (sha256:…), when the deploy pinned one. */
  artifactDigest?: string | null;
  /** The deployment this one rolled back, when it was a rollback (rollbacks never pass through the production guard). */
  rollbackOf?: string | null;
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
  approvals: Array<{ userId: string; at: string; note?: string; email?: string | null; /** Recorded by the V19 Agent on this person's behalf under their approval hand-off: still their one approval. */ byAgent?: boolean; handoffId?: string; conditions?: string[] }>; status: string; decidedNote: string | null;
  createdAt: string; usedAt: string | null; usedByExecutionId: string | null;
}
/** A picture kept with a preview visit. `file` is its name inside the zip; `sha256` is of that file's bytes. */
export interface PackPreviewPicture { file: string; path: string; takenAt: string; sha256: string; bytes: number; width: number; height: number }
/**
 * One look at this commit running, in the desktop preview window, before a deploy approval was decided.
 * `buildMatch` is "same" only when V19 Hosting reported this exact commit live on the host at that moment.
 */
export interface PackPreviewVisit {
  id: string; actor: "person" | "agent"; by: string; host: string; approvalId: string | null;
  startedAt: string; endedAt: string; seconds: number; liveCommitSha: string | null;
  buildMatch: "same" | "different" | "unknown"; buildChanged: boolean;
  pages: Array<{ path: string; title: string; at: string }>;
  /** Navigations the window refused during the visit. */
  refused: Array<{ host: string; reason: string; at: string }>;
  /** The HTTP status the address answered to the desktop's plain request, when one was made. */
  answeredStatus: number | null;
  pictures: PackPreviewPicture[];
  /** What the person said they checked during the look, in their own words. Absent when they wrote nothing. */
  note?: string;
  /** "phone" when the look was taken in the phone-size window. Absent for the normal window. */
  size?: "phone";
}
/**
 * What a change touched when someone decided its deploy approval (V19 Reach), recorded with the decision:
 * apps, customer labels, secrets by name and version (never a value), live flags, code areas inferred from
 * file names, and how the last releases there went. `seen` says whether the person deciding had opened that
 * picture ("same"), opened one that changed before they decided ("changed"), or not opened it.
 */
export interface PackReachRecord {
  id: string; approvalId: string; by: string; decision: "approve" | "reject"; recordedAt: string; digest: string;
  seen: "same" | "changed" | "not_opened"; environment: string | null;
  apps: string[]; customers: string[]; secrets: string[]; flags: string[]; codeAreas: string[];
  lastTimes: number; lastTimesWentWrong: number;
  /** Kubernetes change review the approver saw: verdict and the rules that found something, e.g. "stop: data-delete, cluster-admin". Absent when no manifest changed. */
  kubernetes?: string | null;
  /** Dependency change review the approver saw: verdict, the rules that found something and the version moves, e.g. "look: major-bump (2 new, 5 upgraded)". Absent when no lockfile changed. */
  dependencies?: string | null;
  /** Workflow change review the approver saw: verdict and the rules that found something, e.g. "look: id-token, unpinned-action". Absent when no workflow file changed. */
  workflows?: string | null;
  /** Dockerfile change review the approver saw, e.g. "look: base-unpinned, runs-as-root". Absent when no Dockerfile changed. */
  dockerfiles?: string | null;
  /** Terraform plan review line, e.g. "look: data-replaced (1 to replace)"; absent in older packs. */
  terraformPlan?: string | null;
  /** Terraform change review the approver saw, e.g. "look: open-to-world". Absent when no Terraform file changed. */
  terraform?: string | null;
  /** The commits in the change the approver saw and the tickets their messages name, e.g. "4 commits; tickets PAY-12". */
  commits?: string | null;
}
/**
 * What the production guard decided when this commit was deployed to a guarded production environment: let through
 * with all four rules held ("passed"), let through as a stated fix while production was unhealthy ("fix_forward"), or
 * held ("held", with the refusal). `rules` are the four rules as the guard saw them at that moment; empty when V19
 * could not build the report at all. A guard that let a deploy through does not mean the deploy went out: other gates
 * still apply, and the deployments list says what happened.
 */
export interface PackGuardRecord {
  at: string; environment: string; by: string | null;
  outcome: "passed" | "fix_forward" | "held";
  /** The fix-forward reason (what the deploy fixes); null otherwise. */
  reason: string | null;
  /** Why the guard held the deploy (guard_rules_broken, guard_fix_reason_required, guard_unavailable); null otherwise. */
  refusal: string | null;
  soakMinutes: number | null;
  rules: Array<{ rule: string; status: string; why: string }>;
}
export interface PackAuditEvent { kind: string; subjectId: string; outcome: string; summary: string; actorUserId: string | null; createdAt: string }
export interface ReleaseEvidencePackInput {
  organizationId: string; repositoryFullName: string; commitSha: string; generatedAt: string;
  deployments: PackDeployment[]; checkResults: PackCheckResult[]; auditEvents: PackAuditEvent[];
  approvals?: PackApproval[];
  changeTickets?: PackChangeTicketRecord[];
  auditIntegrity?: PackAuditIntegrity;
  previewVisits?: PackPreviewVisit[];
  reach?: PackReachRecord[];
  productionGuard?: PackGuardRecord[];
  /** What V19's own services (Runner, Secrets, Flags, Watch, On-call) recorded about this release. Absent = not read. */
  v19Services?: Omit<ReleaseServicesInput, "deployments">;
  /** V19 Watch metric and log comparisons for this commit's deployments and canaries, and what Watch did. Absent = not read. */
  watchVerification?: WatchVerification;
  /** Each successful deployment matched with a booked deploy calendar slot. Absent = not read. */
  deploySlots?: PackSlotRecord[];
}
export interface ReleaseEvidencePack {
  format: typeof EVIDENCE_PACK_FORMAT;
  subject: { organizationId: string; repositoryFullName: string; commitSha: string };
  generatedAt: string;
  summary: { deployments: number; successfulDeployments: number; environmentsReached: string[]; checksPassed: number; checksFailed: number; auditEvents: number; approvals: number; artifactDigests: number; supplyChainChecks: number; previewVisits: number; previewPictures: number; reachRecords: number; guardChecks: number; metricComparisons?: number; deploySlots?: { onTime: number; late: number; withoutSlot: number } };
  gaps: string[];
  deployments: PackDeployment[]; checkResults: PackCheckResult[]; auditEvents: PackAuditEvent[]; approvals: PackApproval[]; changeTickets: PackChangeTicketRecord[];
  /** Image digests recorded for this commit by deployments and by build-once artifact checks. */
  artifacts: PackArtifact[];
  /** CI checks that report SBOM, provenance, signing, attestation or vulnerability-scan results. */
  supplyChain: PackCheckResult[];
  /** Looks taken at this commit running, in the desktop preview window. Empty when nobody looked there. */
  previewVisits: PackPreviewVisit[];
  /** What each change touched when its approval was decided (V19 Reach). Empty when none was recorded. */
  reach: PackReachRecord[];
  /** What the production guard decided for this commit on guarded production environments. Empty when none was recorded. */
  productionGuard: PackGuardRecord[];
  /**
   * The same release across V19's own services: one line per service (recorded, nothing for this release, not set
   * up here, or could not be read) and what each recorded. Absent from packs exported before it was added.
   */
  v19Services?: ReleaseServices;
  /**
   * Each comparison V19 Watch made between this release (or its canary) and the release before, with what was
   * queried, both windows, both values and the verdict; and what Watch did about a failing release. Absent from
   * packs exported before it was added.
   */
  watchVerification?: WatchVerification;
  /**
   * Planned vs what happened: each successful deployment and the booked deploy calendar slot it went out in
   * (on time, late, or without one). Absent from packs exported before it was added.
   */
  deploySlots?: PackSlotRecord[];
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
  const previewVisits = [...(input.previewVisits ?? [])]
    .map((v) => ({ ...v, pictures: [...v.pictures].sort(by((p) => p.file)) }))
    .sort(by((v) => `${v.startedAt}\u0000${v.id}`));
  const reach = [...(input.reach ?? [])].sort(by((r) => `${r.recordedAt}\u0000${r.id}`));
  const productionGuard = [...(input.productionGuard ?? [])].sort(by((g) => `${g.at}\u0000${g.environment}\u0000${g.outcome}`));
  const services = input.v19Services ? buildReleaseServices({ ...input.v19Services, deployments: deployments.length }) : null;
  const watch = input.watchVerification ? normalizeWatchVerification(input.watchVerification) : null;
  const timeline = buildTimeline(deployments, checkResults, auditEvents, approvals, changeTickets, previewVisits, reach, productionGuard, services, watch);
  const auditIntegrity = input.auditIntegrity ?? null;
  const successful = deployments.filter((d) => d.status === "completed" && d.conclusion === "success");
  const gaps: string[] = [];
  if (deployments.length === 0) gaps.push("No deployment of this commit is recorded in V19.");
  // Tests V19 Runner ran for this commit count as test evidence even when no outside CI reported a check result.
  if (checkResults.length === 0 && !services?.runnerTests.length) gaps.push("No deployment check results were reported by CI for this commit.");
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
  const otherBuild = [...new Set(previewVisits.filter((v) => v.buildMatch === "different" || v.buildChanged).map((v) => v.host))].sort();
  if (otherBuild.length) gaps.push(`A look at the running release was recorded while ${otherBuild.join(", ")} was serving a different commit, or the commit changed during the look. What was seen there was not this commit.`);
  const changedUnder = reach.filter((r) => r.decision === "approve" && r.seen === "changed");
  if (changedUnder.length) gaps.push(`${changedUnder.length === 1 ? "One approval was" : `${changedUnder.length} approvals were`} given after what the change touched had changed since the approver looked (${changedUnder.map((r) => r.by).join(", ")}). The pack keeps what it touched at the moment of the decision.`);
  const unguarded = guardGapEnvironments(deployments, productionGuard);
  if (unguarded.length) gaps.push(`No production guard check is recorded for the deployment${unguarded.length === 1 ? "" : "s"} to ${unguarded.join(", ")} (the guard was off there, or it was an emergency bypass).`);
  if (services) gaps.push(...releaseServiceGaps(services, successful.length > 0));
  if (watch) gaps.push(...watchVerificationGaps(watch));
  const deploySlots = input.deploySlots ? [...input.deploySlots].sort(by((r) => `${r.sentAt}\u0000${r.deploymentId}`)) : null;
  if (deploySlots) gaps.push(...slotEvidenceGaps(deploySlots));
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
      previewVisits: previewVisits.length,
      previewPictures: previewVisits.reduce((n, v) => n + v.pictures.length, 0),
      reachRecords: reach.length,
      guardChecks: productionGuard.length,
      ...(watch ? { metricComparisons: watch.comparisons.length } : {}),
      ...(deploySlots ? { deploySlots: { onTime: deploySlots.filter((r) => r.outcome === "on_time").length, late: deploySlots.filter((r) => r.outcome === "late").length, withoutSlot: deploySlots.filter((r) => r.outcome === "no_slot").length } } : {}),
    },
    gaps, deployments, checkResults, auditEvents, approvals, changeTickets, artifacts, supplyChain, previewVisits, reach, productionGuard, timeline, auditIntegrity,
    ...(services ? { v19Services: services } : {}),
    ...(watch ? { watchVerification: watch } : {}),
    ...(deploySlots ? { deploySlots } : {}),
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

/** One line for a preview visit, the same wherever the pack lists it. */
export function previewVisitSummary(v: PackPreviewVisit): string {
  const pages = new Set(v.pages.map((p) => p.path)).size;
  const build = v.buildChanged ? "the commit on the address changed during the look" : v.buildMatch === "same" ? "serving this commit" : v.buildMatch === "different" ? `serving a different commit${v.liveCommitSha ? ` (${v.liveCommitSha.slice(0, 12)})` : ""}` : "build not known to V19";
  const who = v.actor === "agent" ? `The V19 Agent (for ${v.by}) checked` : `${v.by} looked at`;
  return `${who} ${v.host} in the ${v.size === "phone" ? "phone-size " : ""}preview window for ${v.seconds}s, ${pages} page${pages === 1 ? "" : "s"}, ${build}${v.answeredStatus !== null ? `, answered ${v.answeredStatus}` : ""}${v.pictures.length ? `, ${v.pictures.length} picture${v.pictures.length === 1 ? "" : "s"} kept` : ""}${v.note ? `; checked: ${v.note}` : ""}`;
}

/** One line for a Reach record, the same wherever the pack lists it. */
export function reachRecordSummary(r: PackReachRecord): string {
  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  const parts = [r.apps.length ? plural(r.apps.length, "app") : null, r.customers.length ? plural(r.customers.length, "customer label") : null, r.secrets.length ? plural(r.secrets.length, "secret") : null, r.flags.length ? plural(r.flags.length, "live flag") : null].filter(Boolean);
  const seen = r.seen === "same" ? "the picture they saw" : r.seen === "changed" ? "it had changed since they looked" : "they had not opened it";
  return `${r.decision === "reject" ? "Rejected" : "Approved"} by ${r.by}: reached ${parts.length ? parts.join(", ") : "nothing on record"}${r.environment ? ` in ${r.environment}` : ""}; ${r.lastTimes ? `${r.lastTimesWentWrong} of the last ${r.lastTimes} releases there went wrong` : "first release on record there"}${r.kubernetes ? `; Kubernetes review ${r.kubernetes}` : ""}${r.dependencies ? `; dependency review ${r.dependencies}` : ""}${r.workflows ? `; workflow review ${r.workflows}` : ""}${r.dockerfiles ? `; Dockerfile review ${r.dockerfiles}` : ""}${r.terraform ? `; Terraform review ${r.terraform}` : ""}${r.terraformPlan ? `; Terraform plan ${r.terraformPlan}` : ""}${r.commits ? `; ${r.commits}` : ""} (${seen})`;
}

function buildTimeline(deployments: readonly PackDeployment[], checks: readonly PackCheckResult[], events: readonly PackAuditEvent[], approvals: readonly PackApproval[], tickets: readonly PackChangeTicketRecord[], previews: readonly PackPreviewVisit[] = [], reach: readonly PackReachRecord[] = [], guard: readonly PackGuardRecord[] = [], services: ReleaseServices | null = null, watch: WatchVerification | null = null): PackTimelineEntry[] {
  const t: PackTimelineEntry[] = [];
  if (watch) {
    for (const c of comparisonsForTimeline(watch.comparisons)) t.push({ at: c.at, kind: `watch.metric_${c.verdict}`, summary: metricComparisonLine(c), ref: c.deployment ?? c.canaryRollout ?? "" });
    for (const a of watch.actions) t.push({ at: a.at, kind: `watch.${a.outcome}`, summary: `V19 Watch, ${a.service} in ${a.environment}: ${watchActionText(a)}`, ref: a.deployment });
  }
  if (services) {
    for (const r of services.runnerTests) if (r.finishedAt) t.push({ at: r.finishedAt, kind: "runner.tested", summary: `V19 Runner: ${runnerTestLine(r)}`, ref: r.jobId });
    for (const f of services.flagFlips) t.push({ at: f.startedAt ?? f.completedAt ?? "", kind: "flag.flipped", summary: `V19 Flags: ${f.flag} turned ${f.turnsOn ? "on" : "off"} in ${f.environment} by ${f.requestedBy} (${f.status})`, ref: f.id });
    for (const i of services.incidents) t.push({ at: i.openedAt, kind: "incident.opened", summary: `${i.severity} incident in ${i.environment}: ${i.title}${i.paged ? " (paged on call)" : ""}`, ref: i.id });
  }
  for (const g of guard) t.push({ at: g.at, kind: `guard.${g.outcome}`, summary: guardRecordSummary(g), ref: g.environment });
  for (const r of reach) t.push({ at: r.recordedAt, kind: "reach.recorded", summary: reachRecordSummary(r), ref: r.approvalId });
  for (const v of previews) t.push({ at: v.startedAt, kind: "preview.visited", summary: previewVisitSummary(v), ref: v.id });
  for (const a of approvals) {
    t.push({ at: a.createdAt, kind: "approval.requested", summary: `Deploy approval requested for ${a.environment} by ${a.requestedByEmail ?? a.requestedBy} (${a.requiredApprovals} needed)`, ref: a.id });
    for (const x of a.approvals) t.push({ at: x.at, kind: "approval.granted", summary: x.byAgent ? `Approved by the V19 Agent on behalf of ${x.email ?? x.userId} for ${a.environment}, under their hand-off` : `Approved by ${x.email ?? x.userId} for ${a.environment}`, ref: a.id });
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

const RULE_TITLE: Record<string, string> = { watched: "watched", proven_below: "proven below production", no_fire: "no fire", someone_on_call: "someone on call" };

/** One line for a production guard record, the same wherever the pack lists it. */
export function guardRecordSummary(g: PackGuardRecord): string {
  const who = g.by ? ` (${g.by})` : "";
  if (g.outcome === "passed") return `Production guard let it into ${g.environment}${who}: watched, proven below production${g.soakMinutes ? ` for ${g.soakMinutes} minutes` : ""}, no fire, someone on call`;
  if (g.outcome === "fix_forward") return `Production guard let it into unhealthy ${g.environment} as a stated fix${who}: ${g.reason ?? "no reason recorded"}`;
  const bad = g.rules.filter((r) => r.status === "broken" || r.status === "unknown").map((r) => `${RULE_TITLE[r.rule] ?? r.rule} ${r.status === "unknown" ? "unknown" : "broken"}`);
  return `Production guard held it from ${g.environment}${who}: ${bad.length ? bad.join(", ") : g.refusal ?? "could not check"}`;
}

/**
 * Production environments this commit was deployed to (not a rollback) with no guard record letting it through. Only
 * asked when the guard decided something for this commit at all, so workspaces that don't use the guard get no gap.
 */
function guardGapEnvironments(deployments: readonly PackDeployment[], guard: readonly PackGuardRecord[]): string[] {
  if (!guard.length) return [];
  const letThrough = new Set(guard.filter((g) => g.outcome !== "held").map((g) => g.environment));
  return [...new Set(deployments.filter((d) => d.environmentTier === "prod" && !d.rollbackOf && !letThrough.has(d.environment)).map((d) => d.environment))].sort();
}

const GUARD_RULE_NAMES = new Set(["watched", "proven_below", "no_fire", "someone_on_call"]);
const GUARD_RULE_STATUSES = new Set(["met", "broken", "unknown", "not_applicable"]);

/**
 * A production guard record from an audit row (pure): guard.release_checked, or release.gate_refused when the guard
 * refused. The row's detail is stored JSON, so anything malformed is dropped rather than guessed. Null when the row
 * is not a guard decision for this repository and commit.
 */
export function packGuardRecord(row: { kind: string; at: string; detail: unknown; environment: string; by: string | null }, subject: { repositoryFullName: string; commitSha: string }): PackGuardRecord | null {
  const d = row.detail && typeof row.detail === "object" && !Array.isArray(row.detail) ? (row.detail as Record<string, unknown>) : null;
  if (!d || typeof d.commitSha !== "string" || d.commitSha.toLowerCase() !== subject.commitSha.toLowerCase()) return null;
  if (typeof d.repositoryFullName !== "string" || d.repositoryFullName.toLowerCase() !== subject.repositoryFullName.toLowerCase()) return null;
  const rules = (Array.isArray(d.rules) ? d.rules : []).flatMap((r) => {
    const x = r && typeof r === "object" ? (r as Record<string, unknown>) : null;
    return x && typeof x.rule === "string" && GUARD_RULE_NAMES.has(x.rule) && typeof x.status === "string" && GUARD_RULE_STATUSES.has(x.status) && typeof x.why === "string" ? [{ rule: x.rule, status: x.status, why: x.why.slice(0, 500) }] : [];
  });
  const soakMinutes = typeof d.soakMinutes === "number" && Number.isInteger(d.soakMinutes) ? d.soakMinutes : null;
  const base = { at: row.at, environment: row.environment, by: row.by, soakMinutes, rules };
  if (row.kind === "guard.release_checked") {
    const fixForward = d.decision === "fix_forward";
    return { ...base, outcome: fixForward ? "fix_forward" : "passed", reason: fixForward && typeof d.reason === "string" ? d.reason.slice(0, 500) : null, refusal: null };
  }
  if (row.kind === "release.gate_refused" && typeof d.reason === "string" && d.reason.startsWith("guard_")) {
    return { ...base, outcome: "held", reason: null, refusal: d.reason };
  }
  return null;
}

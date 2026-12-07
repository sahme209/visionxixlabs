/**
 * Custody thread (pure kernel). Lays out one release's proof as a picture, from the same release
 * evidence pack a customer downloads (lib/releaseops/releaseEvidencePack.ts):
 *   - each person who touched the release is a line across the top;
 *   - the change is one bright thread; a key drops from a person's line where they acted;
 *   - at a gate, the person who asked gets a locked slot (they cannot approve their own request);
 *   - the thread ends in the signed audit chain.
 * It only restates what the pack records. Where the pack has a gap, the step says so.
 *
 * No I/O and no React; custodyThreadRender.ts draws the result for the cockpit and the desktop app.
 */
import { buildCloseUp, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

// The fields read here, declared structurally so the desktop bundle does not pull in the pack builder
// (which needs Node). A ReleaseEvidencePack satisfies CustodyRecord; a test keeps the two in step.
interface PackApproval {
  environment: string; requestedBy: string; requestedByEmail?: string | null; requiredApprovals: number; approvers?: string;
  approvals: Array<{ userId: string; at: string; email?: string | null }>; status: string; createdAt: string; usedAt: string | null;
}
interface PackDeployment {
  environment: string; triggeredByUserId: string; status: string; conclusion: string | null; rollbackStatus: string;
  pullRequestUrl: string | null; createdAt: string; completedAt: string | null; changeTicket?: string | null;
}
interface PackCheck { checkKey: string; status: string; reportedAt: string }

/** The parts of the evidence pack the picture reads. The pages send only this, not the audit events. */
export interface CustodyRecord {
  subject: { repositoryFullName: string; commitSha: string };
  approvals: PackApproval[]; deployments: PackDeployment[]; checkResults: PackCheck[]; supplyChain: PackCheck[]; artifacts: unknown[];
  auditIntegrity: { latestSeal: { sequence: number; sealHash: string; sealedThrough: string; signed: boolean; signatureKeyId: string | null } | null; eventsCoveredBySeal: number; eventsNotYetSealed: number } | null;
  gaps: string[];
}
export function custodyRecordOf(pack: CustodyRecord): CustodyRecord {
  const { subject, approvals, deployments, checkResults, supplyChain, artifacts, auditIntegrity, gaps } = pack;
  return { subject, approvals, deployments, checkResults, supplyChain, artifacts, auditIntegrity, gaps };
}

export type CtTone = "ok" | "bad" | "wait" | "none";
export interface CtPerson { id: string; label: string; role: string; initials: string; y: number }
export interface CtStep { id: string; x: number; kind: "asked" | "checked" | "signed" | "gate" | "deployed" | "sealed"; title: string; when: string; lines: string[]; tone: CtTone }
export interface CtKey { personId: string; stepId: string; x: number; y: number; initials: string; kind: "asked" | "approved" | "self_approved" | "locked"; title: string }
export interface CtSeal { sequence: number; hashTail: string; signed: boolean; keyId: string | null; covered: number; notYetSealed: number }
/** What one step of the thread opens: every recorded moment behind it. Turned into a close-up by ctCloseUp. */
export interface CtDetail { title: string; kicker: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: Array<CloseUpFact | false> }
export const CT_MAX_MOMENTS = 12;
export interface CtScene {
  width: number; height: number; x0: number; x1: number; threadY: number; chainY: number; labelWidth: number;
  people: CtPerson[]; steps: CtStep[]; keys: CtKey[]; seal: CtSeal | null;
  /** Keys a gate still needs: empty slots nobody has filled yet. */
  openSlots: Array<{ stepId: string; x: number }>;
  /** Where the change stopped (a gate still waiting or rejected); the thread is dotted from there on. */
  stoppedAtX: number | null;
  /** Plain one-line findings for the header: people involved, self-approval, sealing. */
  verdict: { people: number; selfApproved: boolean; lockedSlots: number; sealed: boolean };
  hiddenPeople: number;
  gaps: string[];
  details: Record<string, CtDetail>;
}

const MAX_PEOPLE = 6;
const PERSON_GAP = 52;
const MIN_STEP = 148;

const short = (id: string) => (id.length > 8 ? `…${id.slice(-6)}` : id);
export function personLabel(userId: string, email?: string | null): string { return email ? email.split("@")[0] : `user ${short(userId)}`; }
export function personInitials(userId: string, email?: string | null): string {
  const base = email ? email.split("@")[0] : userId;
  const parts = base.split(/[._\-\s]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : base.replace(/[^A-Za-z0-9]/g, "").slice(0, 2);
  return (letters || "?").toUpperCase();
}
const ASKED = "asked for the change";
function roleLine(roles: Set<string>): string {
  const envs = [...roles].filter((r) => r !== ASKED);
  if (!envs.length) return ASKED;
  return `${roles.has(ASKED) ? "asked and approved" : "approved"} ${envs.join(", ")}`;
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const deployTone = (d: PackDeployment): CtTone => (d.conclusion === "success" ? "ok" : d.conclusion && d.conclusion !== "success" ? "bad" : d.status === "failed" || d.rollbackStatus === "rolled_back" ? "bad" : "wait");
const deployWord = (d: PackDeployment) => (d.rollbackStatus === "rolled_back" ? "rolled back" : d.conclusion === "success" ? "deployed" : d.conclusion ? d.conclusion.replaceAll("_", " ") : d.status.replaceAll("_", " "));

export function buildCustodyThread(input: { pack: CustodyRecord; width: number; formatWhen?: (d: Date) => string }): CtScene {
  const { pack } = input;
  const formatWhen = input.formatWhen ?? ((d: Date) => d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
  const when = (iso: string | null | undefined) => (iso && Number.isFinite(Date.parse(iso)) ? formatWhen(new Date(iso)) : "");
  const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

  // Environments in the order the release reached them (first approval request or first deployment).
  const envFirst = new Map<string, number>();
  const note = (env: string, t: number) => { if (Number.isFinite(t)) envFirst.set(env, Math.min(envFirst.get(env) ?? Infinity, t)); else if (!envFirst.has(env)) envFirst.set(env, Infinity); };
  for (const a of pack.approvals) note(a.environment, time(a.createdAt));
  for (const d of pack.deployments) note(d.environment, time(d.createdAt));
  const environments = [...envFirst.entries()].sort((a, b) => a[1] - b[1]).map(([e]) => e);

  // People: whoever asked first, then approvers in the order they acted.
  const people = new Map<string, { id: string; email: string | null; roles: Set<string> }>();
  const person = (id: string, email: string | null | undefined, role: string) => {
    const p = people.get(id) ?? { id, email: email ?? null, roles: new Set<string>() };
    if (email && !p.email) p.email = email;
    p.roles.add(role); people.set(id, p);
  };
  const firstDeployment = [...pack.deployments].sort((a, b) => time(a.createdAt) - time(b.createdAt))[0];
  const firstApproval = [...pack.approvals].sort((a, b) => time(a.createdAt) - time(b.createdAt))[0];
  const askedAt = [firstApproval?.createdAt, firstDeployment?.createdAt].filter((v): v is string => Boolean(v)).sort()[0] ?? null;
  const requesterId = firstApproval && (!firstDeployment || time(firstApproval.createdAt) <= time(firstDeployment.createdAt)) ? firstApproval.requestedBy : firstDeployment?.triggeredByUserId ?? firstApproval?.requestedBy ?? null;
  if (requesterId) person(requesterId, pack.approvals.find((a) => a.requestedBy === requesterId)?.requestedByEmail, ASKED);
  for (const a of pack.approvals) {
    person(a.requestedBy, a.requestedByEmail, ASKED);
    for (const k of [...a.approvals].sort((x, y) => time(x.at) - time(y.at))) person(k.userId, k.email, a.environment);
  }
  const everyone = [...people.values()];
  const shownPeople = everyone.slice(0, MAX_PEOPLE);

  const width = Math.max(720, Math.round(input.width));
  const labelWidth = width < 900 ? 168 : 216;
  const x0 = labelWidth + 56;
  const top = 72;
  const peopleRows: CtPerson[] = shownPeople.map((p, i) => ({ id: p.id, label: personLabel(p.id, p.email), role: roleLine(p.roles), initials: personInitials(p.id, p.email), y: top + i * PERSON_GAP }));
  const personY = new Map(peopleRows.map((p) => [p.id, p.y]));
  const threadY = top + Math.max(0, peopleRows.length - 1) * PERSON_GAP + 124;

  // Steps along the thread.
  const raw: Omit<CtStep, "x">[] = [];
  raw.push({ id: "asked", kind: "asked", title: "Asked", when: when(askedAt), lines: [`commit ${pack.subject.commitSha.slice(0, 7)}`, ...(firstDeployment?.pullRequestUrl ? [`PR ${firstDeployment.pullRequestUrl.split("/").pop()}`] : [])], tone: "ok" });
  const supply = new Set(pack.supplyChain.map((c) => `${c.checkKey}\u0000${c.reportedAt}`));
  const plainChecks = pack.checkResults.filter((c) => !supply.has(`${c.checkKey}\u0000${c.reportedAt}`));
  const failedPlain = plainChecks.filter((c) => c.status !== "passed" && c.status !== "success").length;
  const lastAt = (rows: { reportedAt: string }[]) => rows.map((r) => r.reportedAt).sort().pop() ?? null;
  raw.push(plainChecks.length
    ? { id: "checked", kind: "checked", title: "Checked", when: when(lastAt(plainChecks)), lines: [`${plural(plainChecks.length - failedPlain, "check")} passed`, ...(failedPlain ? [`${failedPlain} did not pass`] : [])], tone: failedPlain ? "bad" : "ok" }
    : { id: "checked", kind: "checked", title: "Checked", when: "", lines: ["no check results recorded"], tone: "none" });
  const failedSupply = pack.supplyChain.filter((c) => c.status !== "passed" && c.status !== "success").length;
  raw.push(pack.supplyChain.length || pack.artifacts.length
    ? { id: "signed", kind: "signed", title: "Signed and scanned", when: when(lastAt(pack.supplyChain)), lines: [...(pack.supplyChain.length ? [`${plural(pack.supplyChain.length - failedSupply, "check")} passed`] : []), ...(failedSupply ? [`${failedSupply} did not pass`] : []), ...(pack.artifacts.length ? [plural(pack.artifacts.length, "artifact digest")] : [])], tone: failedSupply ? "bad" : "ok" }
    : { id: "signed", kind: "signed", title: "Signed and scanned", when: "", lines: ["no signing or scan check recorded"], tone: "none" });

  const details: Record<string, CtDetail> = {};
  const nameOf = (id: string) => personLabel(id, people.get(id)?.email);
  const passed = (c: PackCheck) => c.status === "passed" || c.status === "success";
  const checkSteps = (rows: PackCheck[]): CloseUpStepInput[] => [...rows].sort((a, b) => a.reportedAt.localeCompare(b.reportedAt)).slice(-CT_MAX_MOMENTS).map((c) => ({ at: c.reportedAt, label: `${c.checkKey}: ${c.status.replaceAll("_", " ")}`, tone: passed(c) ? "ok" : "bad" }));
  const shownOf = (n: number) => n > CT_MAX_MOMENTS && { label: "Shown", value: `The last ${CT_MAX_MOMENTS} of ${n}` };
  details.asked = { kicker: "One step · asked", title: `Change asked for: commit ${pack.subject.commitSha.slice(0, 7)}`, tone: "ok",
    steps: [{ at: askedAt, label: "Asked for the change", by: requesterId ? nameOf(requesterId) : undefined }],
    facts: [{ label: "Repository", value: pack.subject.repositoryFullName }, { label: "Commit", value: pack.subject.commitSha, mono: true }, !!firstDeployment?.pullRequestUrl && { label: "Pull request", value: `#${(firstDeployment.pullRequestUrl as string).split("/").pop()}` }] };
  details.checked = { kicker: "One step · checked", title: plainChecks.length ? `${plural(plainChecks.length, "check result")} recorded` : "No check results recorded", tone: failedPlain ? "bad" : plainChecks.length ? "ok" : "none",
    steps: checkSteps(plainChecks), facts: [{ label: "Passed", value: String(plainChecks.length - failedPlain) }, { label: "Did not pass", value: String(failedPlain) }, shownOf(plainChecks.length)] };
  details.signed = { kicker: "One step · signed and scanned", title: pack.supplyChain.length ? `${plural(pack.supplyChain.length, "signing or scan check")} recorded` : "No signing or scan check recorded", tone: failedSupply ? "bad" : pack.supplyChain.length ? "ok" : "none",
    steps: checkSteps(pack.supplyChain), facts: [{ label: "Passed", value: String(pack.supplyChain.length - failedSupply) }, { label: "Did not pass", value: String(failedSupply) }, { label: "Artifact digests", value: String(pack.artifacts.length) }, shownOf(pack.supplyChain.length)] };

  // The ask, the checks and the signing happen in whatever order the team works; draw them as recorded.
  const opening = raw.splice(0, 3).map((s, i) => ({ s, i, t: s.id === "asked" ? time(askedAt) : time(lastAt(s.id === "checked" ? plainChecks : pack.supplyChain)) }));
  opening.sort((a, b) => (Number.isFinite(a.t) && Number.isFinite(b.t) && a.t !== b.t ? a.t - b.t : a.i - b.i));
  raw.push(...opening.map((o) => o.s));

  const gateOf = new Map<string, PackApproval>();
  for (const env of environments) {
    const approvals = pack.approvals.filter((a) => a.environment === env).sort((a, b) => time(a.createdAt) - time(b.createdAt));
    const approval = approvals.find((a) => a.usedAt) ?? approvals[approvals.length - 1];
    if (approval) {
      gateOf.set(env, approval);
      const have = approval.approvals.length;
      const met = have >= approval.requiredApprovals && approval.status !== "rejected" && approval.status !== "expired";
      raw.push({ id: `gate:${env}`, kind: "gate", title: `${env} gate`, when: when(approval.approvals.map((k) => k.at).sort().pop() ?? approval.createdAt),
        lines: [`${have} of ${plural(approval.requiredApprovals, "key")}`, ...(approval.approvers ? [approval.approvers] : []), ...(approval.status === "rejected" ? ["rejected"] : approval.status === "expired" ? ["expired"] : [])],
        tone: approval.status === "rejected" ? "bad" : met ? "ok" : "wait" });
      const missing = approval.status === "rejected" || approval.status === "expired" ? 0 : Math.max(0, approval.requiredApprovals - have);
      details[`gate:${env}`] = { kicker: "One gate", title: `${env} gate · ${have} of ${plural(approval.requiredApprovals, "key")}`, tone: approval.status === "rejected" ? "bad" : met ? "ok" : "wait",
        steps: [
          { at: approval.createdAt, label: "Approval asked for", by: nameOf(approval.requestedBy) },
          ...[...approval.approvals].sort((a, b) => a.at.localeCompare(b.at)).map((k): CloseUpStepInput => (k.userId === approval.requestedBy
            ? { at: k.at, label: "Approved their own request", by: personLabel(k.userId, k.email), tone: "bad" }
            : { at: k.at, label: "Turned a key: approved", by: personLabel(k.userId, k.email), tone: "ok" })),
          ...(missing > 0 ? [{ label: `Waiting for ${plural(missing, "more key")}`, tone: "wait" as const, planned: true }] : []),
          ...(approval.usedAt ? [{ at: approval.usedAt, label: "Approval used to deploy" }] : []),
        ],
        facts: [{ label: "Keys needed", value: String(approval.requiredApprovals) }, !!approval.approvers && { label: "Who may approve", value: approval.approvers as string }, { label: "State", value: approval.status.replaceAll("_", " ") },
          approvals.length > 1 && { label: "Requests", value: `${approvals.length} for this gate; this is the one ${approval.usedAt ? "that was used" : "made last"}` }] };
    }
    const deploys = pack.deployments.filter((d) => d.environment === env).sort((a, b) => time(a.createdAt) - time(b.createdAt));
    const d = deploys.find((x) => x.conclusion === "success") ?? deploys[deploys.length - 1];
    if (d) details[`deployed:${env}`] = { kicker: "One deploy", title: `In ${env}: ${deployWord(d)}`, tone: deployTone(d),
      steps: deploys.slice(-CT_MAX_MOMENTS / 2).flatMap((x, i, all): CloseUpStepInput[] => [
        { at: x.createdAt, label: deploys.length > 1 ? `Attempt ${deploys.length - all.length + i + 1} started` : "Deploy started", by: nameOf(x.triggeredByUserId) },
        ...(x.completedAt ? [{ at: x.completedAt, label: `Ended: ${deployWord(x)}`, tone: deployTone(x) }] : [{ label: "No end recorded yet", planned: true }]),
      ]),
      facts: [!!d.changeTicket && { label: "Ticket", value: d.changeTicket as string }, !!d.pullRequestUrl && { label: "Pull request", value: `#${(d.pullRequestUrl as string).split("/").pop()}` }, { label: "Attempts", value: String(deploys.length) }] };
    if (d) raw.push({ id: `deployed:${env}`, kind: "deployed", title: `In ${env}`, when: when(d.completedAt ?? d.createdAt), lines: [deployWord(d), ...(d.changeTicket ? [`ticket ${d.changeTicket}`] : []), ...(deploys.length > 1 ? [plural(deploys.length, "attempt")] : [])], tone: deployTone(d) });
  }
  const latest = pack.auditIntegrity?.latestSeal ?? null;
  const seal: CtSeal | null = latest ? { sequence: latest.sequence, hashTail: latest.sealHash.slice(-4), signed: latest.signed, keyId: latest.signatureKeyId, covered: pack.auditIntegrity!.eventsCoveredBySeal, notYetSealed: pack.auditIntegrity!.eventsNotYetSealed } : null;
  raw.push(seal
    ? { id: "sealed", kind: "sealed", title: "Sealed", when: when(latest!.sealedThrough), lines: [`window ${seal.sequence}`, seal.signed ? "signed" : "not signed"], tone: "ok" }
    : { id: "sealed", kind: "sealed", title: "Not sealed yet", when: "", lines: ["the next seal covers it"], tone: "none" });

  details.sealed = seal
    ? { kicker: "The audit seal", title: `Sealed in audit window ${seal.sequence}`, tone: "ok", steps: [{ at: latest!.sealedThrough, label: `Window ${seal.sequence} sealed through this moment`, note: seal.signed ? "Signed, so a later edit to any record in it would show." : "Hashed but not signed.", tone: "ok" }],
        facts: [{ label: "Seal hash", value: latest!.sealHash, mono: true }, { label: "Signed", value: seal.signed ? "Yes" : "No" }, !!seal.keyId && { label: "Signing key", value: seal.keyId as string, mono: true }, { label: "Records covered", value: String(seal.covered) }, { label: "Not yet sealed", value: String(seal.notYetSealed) }] }
    : { kicker: "The audit seal", title: "Not sealed yet", tone: "none", steps: [{ label: "The next seal covers this release", planned: true }], facts: [] };

  const span = Math.max(MIN_STEP * (raw.length - 1), width - x0 - 120);
  const sceneWidth = Math.max(width, x0 + span + 120);
  const steps: CtStep[] = raw.map((s, i) => ({ ...s, x: x0 + (raw.length > 1 ? (span * i) / (raw.length - 1) : 0) }));
  const stepX = new Map(steps.map((s) => [s.id, s.x]));

  // Keys.
  const keys: CtKey[] = [];
  const openSlots: Array<{ stepId: string; x: number }> = [];
  let selfApproved = false; let lockedSlots = 0;
  if (requesterId && personY.has(requesterId)) keys.push({ personId: requesterId, stepId: "asked", x: stepX.get("asked")!, y: personY.get(requesterId)!, initials: peopleRows.find((p) => p.id === requesterId)!.initials, kind: "asked", title: `${peopleRows.find((p) => p.id === requesterId)!.label} asked for the change` });
  for (const [env, approval] of gateOf) {
    const gx = stepX.get(`gate:${env}`)!;
    const approvers = [...approval.approvals].sort((a, b) => time(a.at) - time(b.at));
    const asker = approval.requestedBy;
    const askerApproved = approvers.some((k) => k.userId === asker);
    const missing = approval.status === "rejected" || approval.status === "expired" ? 0 : Math.max(0, approval.requiredApprovals - approvers.length);
    const slots = approvers.length + missing + (askerApproved || approval.requiredApprovals === 0 ? 0 : 1);
    let slot = 0;
    const xAt = (i: number) => gx + (i - (slots - 1) / 2) * 30;
    if (!askerApproved && approval.requiredApprovals > 0) {
      lockedSlots += 1;
      const p = peopleRows.find((r) => r.id === asker);
      if (p) keys.push({ personId: asker, stepId: `gate:${env}`, x: xAt(slot), y: p.y, initials: p.initials, kind: "locked", title: `${p.label} asked for it, so cannot approve it` });
      slot += 1;
    }
    for (const k of approvers) {
      const p = peopleRows.find((r) => r.id === k.userId);
      const self = k.userId === asker;
      if (self) selfApproved = true;
      if (p) keys.push({ personId: k.userId, stepId: `gate:${env}`, x: xAt(slot), y: p.y, initials: p.initials, kind: self ? "self_approved" : "approved", title: `${p.label} approved ${env}${self ? " (their own request)" : ""}${when(k.at) ? `, ${when(k.at)}` : ""}` });
      slot += 1;
    }
    for (let i = 0; i < missing; i += 1) { openSlots.push({ stepId: `gate:${env}`, x: xAt(slot) }); slot += 1; }
  }
  const stopped = steps.find((st) => st.kind === "gate" && (st.tone === "wait" || st.tone === "bad"));

  const chainY = threadY + 176;
  return {
    width: sceneWidth, height: chainY + 64, x0, x1: x0 + span, threadY, chainY, labelWidth,
    people: peopleRows, steps, keys, seal, openSlots, stoppedAtX: stopped ? stopped.x : null,
    verdict: { people: everyone.length, selfApproved, lockedSlots, sealed: Boolean(seal) },
    hiddenPeople: everyone.length - shownPeople.length,
    gaps: pack.gaps,
    details,
  };
}

/** The close-up of one step of the thread, every time to the second; null when the id is not on the scene. */
export function ctCloseUp(scene: CtScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  return d ? buildCloseUp({ id, title: d.title, kicker: d.kicker, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone }) : null;
}

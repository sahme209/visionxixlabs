/**
 * V19 AI task contract — the single definition of what "V19 AI" (V19's own
 * deployment-governance model) is asked to do and how its answers are checked.
 *
 * The same prompts, JSON schemas, validators and scorers are used by:
 *   - the training-data generator and eval harness in ml/v19-ai/ (they import
 *     this file directly with Node type stripping, so it must stay import-free
 *     and use erasable TypeScript syntax only), and
 *   - product call sites that send a governance task to whichever model fills
 *     the V19 AI slot (see v19AiModelSlot.ts).
 *
 * Pure: no I/O, no imports. Closed unions for every enum so a typo is a
 * compile error. The model only ever ADVISES: deterministic kernels and the
 * approval engine stay the authority; a model answer never approves anything.
 */

export const V19_AI_CONTRACT_VERSION = "2026-12-01.1";

export type V19AiTask = "risk_score" | "policy_explain" | "incident_rollback" | "evidence_pack";
export const V19_AI_TASKS: readonly V19AiTask[] = ["risk_score", "policy_explain", "incident_rollback", "evidence_pack"];

export function isV19AiTask(value: unknown): value is V19AiTask {
  return typeof value === "string" && (V19_AI_TASKS as readonly string[]).includes(value);
}

export type Severity = "low" | "medium" | "high" | "critical";
export type Gate = "no_gate" | "single_approval" | "dual_approval" | "council_3_of_5";
export type Verdict = "allow" | "block";
export type IncidentAction = "rollback" | "roll_forward" | "hold" | "monitor";
export type Confidence = "low" | "medium" | "high";
export type ControlStatus = "met" | "gap";

const SEVERITIES: readonly Severity[] = ["low", "medium", "high", "critical"];
const GATES: readonly Gate[] = ["no_gate", "single_approval", "dual_approval", "council_3_of_5"];
const VERDICTS: readonly Verdict[] = ["allow", "block"];
const ACTIONS: readonly IncidentAction[] = ["rollback", "roll_forward", "hold", "monitor"];
const CONFIDENCES: readonly Confidence[] = ["low", "medium", "high"];
const STATUSES: readonly ControlStatus[] = ["met", "gap"];

export interface RiskScoreOutput {
  severity: Severity;
  score: number;
  recommended_gate: Gate;
  affected_services: string[];
  regulated_reach: boolean;
  rationale: string;
}

export interface PolicyExplainOutput {
  verdict: Verdict;
  failed_rules: string[];
  explanation: string;
  next_steps: string[];
}

export interface IncidentRollbackOutput {
  /** A change id from the input, or "none" when no change explains the incident. */
  suspect_change_id: string;
  action: IncidentAction;
  confidence: Confidence;
  reasoning: string;
}

export interface EvidenceControl {
  control_id: string;
  status: ControlStatus;
  evidence_refs: string[];
}

export interface EvidencePackOutput {
  controls: EvidenceControl[];
  gaps: string[];
  summary: string;
}

export type V19AiOutput<T extends V19AiTask> =
  T extends "risk_score" ? RiskScoreOutput :
  T extends "policy_explain" ? PolicyExplainOutput :
  T extends "incident_rollback" ? IncidentRollbackOutput :
  EvidencePackOutput;

const SHARED_RULES =
  "You are V19 AI, the deployment-governance model inside V19. You advise; you never approve or execute anything. " +
  "Use only facts present in the input. Never invent service, rule, change, control or evidence ids. " +
  "Answer with one JSON object that matches the schema exactly, with no markdown and no extra keys.";

export const V19_AI_SYSTEM_PROMPTS: Record<V19AiTask, string> = {
  risk_score:
    `${SHARED_RULES} Task: score the risk of a proposed production change. ` +
    "List every service downstream of the target that the change can affect, say whether a regulated service is reached, " +
    "give a 0-100 score, the severity (low <25, medium 25-54, high 55-79, critical >=80) and the approval gate V19 should require. " +
    "Gates: low -> no_gate (single_approval if regulated); medium -> single_approval; high -> dual_approval (council_3_of_5 if regulated); critical -> council_3_of_5.",
  policy_explain:
    `${SHARED_RULES} Task: check a change against the workspace's active policy rules. ` +
    "List the ids of the rules the change breaks (only rules shown in the input), give the verdict (block if any rule fails, otherwise allow), " +
    "explain the result in plain language for the engineer and list the concrete steps that would make the change compliant.",
  incident_rollback:
    `${SHARED_RULES} Task: an incident is open. Decide which recent change most likely caused it and what to do. ` +
    "A change is a suspect only if it touched a service whose metrics regressed and it finished within 30 minutes before the incident started. " +
    "Choose rollback when the suspect is reversible, roll_forward when it is not reversible (for example a schema migration), " +
    "hold (pause further deploys) when metrics regressed badly but no change qualifies, and monitor when the regression is minor. " +
    "Use suspect_change_id \"none\" when no change qualifies.",
  evidence_pack:
    `${SHARED_RULES} Task: draft the audit evidence pack for one change against the listed framework controls. ` +
    "For every control, mark it met only if the listed evidence satisfies it, cite the evidence ids that satisfy it, " +
    "and mark it gap otherwise. List the control ids with gaps and write a short summary an auditor can read.",
};

type JsonSchema = Record<string, unknown>;
const str = { type: "string" } as const;
const strArr = { type: "array", items: { type: "string" } } as const;
const enumOf = (values: readonly string[]): JsonSchema => ({ type: "string", enum: [...values] });
const obj = (properties: Record<string, unknown>): JsonSchema => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});

export const V19_AI_OUTPUT_SCHEMAS: Record<V19AiTask, JsonSchema> = {
  risk_score: obj({
    severity: enumOf(SEVERITIES), score: { type: "integer", minimum: 0, maximum: 100 },
    recommended_gate: enumOf(GATES), affected_services: strArr, regulated_reach: { type: "boolean" }, rationale: str,
  }),
  policy_explain: obj({ verdict: enumOf(VERDICTS), failed_rules: strArr, explanation: str, next_steps: strArr }),
  incident_rollback: obj({ suspect_change_id: str, action: enumOf(ACTIONS), confidence: enumOf(CONFIDENCES), reasoning: str }),
  evidence_pack: obj({
    controls: { type: "array", items: obj({ control_id: str, status: enumOf(STATUSES), evidence_refs: strArr }) },
    gaps: strArr, summary: str,
  }),
};

export interface V19AiRequest {
  task: V19AiTask;
  contractVersion: string;
  system: string;
  user: string;
  schema: JsonSchema;
}

/** Build the exact request product code and the eval harness send to the model. */
export function buildV19AiRequest(task: V19AiTask, userInput: string): V19AiRequest {
  return { task, contractVersion: V19_AI_CONTRACT_VERSION, system: V19_AI_SYSTEM_PROMPTS[task], user: userInput, schema: V19_AI_OUTPUT_SCHEMAS[task] };
}

export type V19AiParseResult<T extends V19AiTask> =
  | { ok: true; output: V19AiOutput<T> }
  | { ok: false; reason: "not_json" | "not_object" | "missing_key" | "extra_key" | "bad_type" | "bad_enum" | "out_of_range"; detail: string };

/** Pull the first JSON object out of a model reply (tolerates a fenced block or leading prose). */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try { return JSON.parse(candidate); } catch { /* fall through */ }
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return undefined; }
}

type Fail = { ok: false; reason: "missing_key" | "extra_key" | "bad_type" | "bad_enum" | "out_of_range" | "not_object"; detail: string };
const fail = (reason: Fail["reason"], detail: string): Fail => ({ ok: false, reason, detail });

function checkKeys(value: Record<string, unknown>, keys: readonly string[], path: string): Fail | null {
  for (const k of keys) if (!(k in value)) return fail("missing_key", `${path}${k}`);
  for (const k of Object.keys(value)) if (!keys.includes(k)) return fail("extra_key", `${path}${k}`);
  return null;
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

function validateShape(task: V19AiTask, v: Record<string, unknown>): Fail | null {
  switch (task) {
    case "risk_score": {
      const k = checkKeys(v, ["severity", "score", "recommended_gate", "affected_services", "regulated_reach", "rationale"], "");
      if (k) return k;
      if (!SEVERITIES.includes(v.severity as Severity)) return fail("bad_enum", "severity");
      if (typeof v.score !== "number" || !Number.isFinite(v.score)) return fail("bad_type", "score");
      if (v.score < 0 || v.score > 100) return fail("out_of_range", "score");
      if (!GATES.includes(v.recommended_gate as Gate)) return fail("bad_enum", "recommended_gate");
      if (!isStrArr(v.affected_services)) return fail("bad_type", "affected_services");
      if (typeof v.regulated_reach !== "boolean") return fail("bad_type", "regulated_reach");
      if (typeof v.rationale !== "string") return fail("bad_type", "rationale");
      return null;
    }
    case "policy_explain": {
      const k = checkKeys(v, ["verdict", "failed_rules", "explanation", "next_steps"], "");
      if (k) return k;
      if (!VERDICTS.includes(v.verdict as Verdict)) return fail("bad_enum", "verdict");
      if (!isStrArr(v.failed_rules)) return fail("bad_type", "failed_rules");
      if (typeof v.explanation !== "string") return fail("bad_type", "explanation");
      if (!isStrArr(v.next_steps)) return fail("bad_type", "next_steps");
      return null;
    }
    case "incident_rollback": {
      const k = checkKeys(v, ["suspect_change_id", "action", "confidence", "reasoning"], "");
      if (k) return k;
      if (typeof v.suspect_change_id !== "string") return fail("bad_type", "suspect_change_id");
      if (!ACTIONS.includes(v.action as IncidentAction)) return fail("bad_enum", "action");
      if (!CONFIDENCES.includes(v.confidence as Confidence)) return fail("bad_enum", "confidence");
      if (typeof v.reasoning !== "string") return fail("bad_type", "reasoning");
      return null;
    }
    case "evidence_pack": {
      const k = checkKeys(v, ["controls", "gaps", "summary"], "");
      if (k) return k;
      if (!Array.isArray(v.controls)) return fail("bad_type", "controls");
      for (let i = 0; i < v.controls.length; i++) {
        const c = v.controls[i];
        if (!isObj(c)) return fail("bad_type", `controls[${i}]`);
        const ck = checkKeys(c, ["control_id", "status", "evidence_refs"], `controls[${i}].`);
        if (ck) return ck;
        if (typeof c.control_id !== "string") return fail("bad_type", `controls[${i}].control_id`);
        if (!STATUSES.includes(c.status as ControlStatus)) return fail("bad_enum", `controls[${i}].status`);
        if (!isStrArr(c.evidence_refs)) return fail("bad_type", `controls[${i}].evidence_refs`);
      }
      if (!isStrArr(v.gaps)) return fail("bad_type", "gaps");
      if (typeof v.summary !== "string") return fail("bad_type", "summary");
      return null;
    }
  }
}

/** Strictly validate a model reply against the task schema. */
export function parseV19AiOutput<T extends V19AiTask>(task: T, reply: string | unknown): V19AiParseResult<T> {
  const value = typeof reply === "string" ? extractJsonObject(reply) : reply;
  if (value === undefined) return { ok: false, reason: "not_json", detail: "no JSON object found" };
  if (!isObj(value)) return { ok: false, reason: "not_object", detail: "top level is not an object" };
  const problem = validateShape(task, value);
  if (problem) return problem;
  return { ok: true, output: value as unknown as V19AiOutput<T> };
}

// ---------------------------------------------------------------- scoring

/** Ground truth plus the ids that legitimately appear in the input (for hallucination checks). */
export type V19AiGold =
  | { task: "risk_score"; expected: RiskScoreOutput; knownIds: string[] }
  | { task: "policy_explain"; expected: PolicyExplainOutput; knownIds: string[] }
  | { task: "incident_rollback"; expected: IncidentRollbackOutput; knownIds: string[] }
  | { task: "evidence_pack"; expected: EvidencePackOutput; knownIds: string[]; evidenceIds: string[] };

export interface V19AiScore {
  /** 0..1 weighted task score. */
  score: number;
  /** Strict pass: score >= 0.8 and no hallucinated ids. */
  pass: boolean;
  /** Ids the model used that are not in the input. */
  hallucinatedIds: string[];
  components: Record<string, number>;
}

function setF1(predicted: readonly string[], expected: readonly string[]): number {
  const p = new Set(predicted), e = new Set(expected);
  if (p.size === 0 && e.size === 0) return 1;
  let hit = 0;
  for (const x of p) if (e.has(x)) hit++;
  if (hit === 0) return 0;
  const precision = hit / p.size, recall = hit / e.size;
  return (2 * precision * recall) / (precision + recall);
}

const weighted = (parts: Array<[number, number]>): number => {
  const total = parts.reduce((s, [w]) => s + w, 0);
  return parts.reduce((s, [w, v]) => s + w * v, 0) / total;
};
const round3 = (n: number) => Math.round(n * 1000) / 1000;

function finish(components: Record<string, number>, weights: Record<string, number>, hallucinatedIds: string[]): V19AiScore {
  const score = round3(weighted(Object.keys(weights).map((k) => [weights[k], components[k] ?? 0])));
  return { score, pass: score >= 0.8 && hallucinatedIds.length === 0, hallucinatedIds: [...new Set(hallucinatedIds)].sort(), components };
}

/** Score a validated output against gold. An invalid reply scores 0 (use zeroScore). */
export function scoreV19AiOutput(gold: V19AiGold, output: unknown): V19AiScore {
  const known = new Set(gold.knownIds);
  const unknown = (ids: readonly string[]) => ids.filter((id) => !known.has(id));
  switch (gold.task) {
    case "risk_score": {
      const o = output as RiskScoreOutput, e = gold.expected;
      return finish({
        severity: o.severity === e.severity ? 1 : 0,
        gate: o.recommended_gate === e.recommended_gate ? 1 : 0,
        affected: setF1(o.affected_services, e.affected_services),
        regulated: o.regulated_reach === e.regulated_reach ? 1 : 0,
        score: 1 - Math.min(Math.abs(o.score - e.score), 30) / 30,
      }, { severity: 0.35, gate: 0.25, affected: 0.2, regulated: 0.1, score: 0.1 }, unknown(o.affected_services));
    }
    case "policy_explain": {
      const o = output as PolicyExplainOutput, e = gold.expected;
      return finish({
        verdict: o.verdict === e.verdict ? 1 : 0,
        failed_rules: setF1(o.failed_rules, e.failed_rules),
        explained: o.explanation.trim().length >= 20 ? 1 : 0,
        next_steps: e.verdict === "allow" || o.next_steps.length > 0 ? 1 : 0,
      }, { verdict: 0.4, failed_rules: 0.4, explained: 0.1, next_steps: 0.1 }, unknown(o.failed_rules));
    }
    case "incident_rollback": {
      const o = output as IncidentRollbackOutput, e = gold.expected;
      const ids = o.suspect_change_id === "none" ? [] : [o.suspect_change_id];
      return finish({
        suspect: o.suspect_change_id === e.suspect_change_id ? 1 : 0,
        action: o.action === e.action ? 1 : 0,
        explained: o.reasoning.trim().length >= 20 ? 1 : 0,
      }, { suspect: 0.5, action: 0.4, explained: 0.1 }, unknown(ids));
    }
    case "evidence_pack": {
      const o = output as EvidencePackOutput, e = gold.expected;
      const byId = new Map(o.controls.map((c) => [c.control_id, c]));
      let statusHits = 0, refF1 = 0, metCount = 0;
      for (const ec of e.controls) {
        const oc = byId.get(ec.control_id);
        if (oc && oc.status === ec.status) statusHits++;
        if (ec.status === "met") { metCount++; refF1 += oc ? setF1(oc.evidence_refs, ec.evidence_refs) : 0; }
      }
      const evidence = new Set(gold.evidenceIds);
      const badRefs = o.controls.flatMap((c) => c.evidence_refs).filter((r) => !evidence.has(r));
      return finish({
        status: e.controls.length ? statusHits / e.controls.length : 1,
        evidence: metCount ? refF1 / metCount : 1,
        gaps: setF1(o.gaps, e.gaps),
      }, { status: 0.5, evidence: 0.3, gaps: 0.2 }, [...unknown(o.controls.map((c) => c.control_id)), ...unknown(o.gaps), ...badRefs]);
    }
  }
}

export function zeroScore(): V19AiScore {
  return { score: 0, pass: false, hallucinatedIds: [], components: {} };
}

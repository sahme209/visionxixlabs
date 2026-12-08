/**
 * The free history check (pure). A buyer runs one read-only command against their own cloud, drops the
 * output on /check, and sees which production changes of the last 90 days no pipeline made. Everything
 * here runs in the browser: the page never sends the file anywhere.
 *
 * It reuses the same event normalizer V19 uses for watched accounts (observedChange.ts), so the check and
 * the product agree on what counts as a change. It never says a change was wrong: only that no pipeline
 * identity the person named made it.
 */
import { normalizeEvent, type NormalizedChangeEvent, type ObservedProvider } from "./observedChange";

export const HISTORY_DAYS = 90;
/** Rows kept from one file. Enough for a busy account's 90 days of writes; more is cut and said so. */
export const HISTORY_MAX_EVENTS = 50_000;

export type HistorySource = "aws" | "azure" | "gcp";
const SOURCE_OF: Partial<Record<ObservedProvider, HistorySource>> = { aws_cloudtrail: "aws", azure_activity: "azure", gcp_audit: "gcp" };
export const HISTORY_SOURCE_LABEL: Record<HistorySource, string> = { aws: "AWS CloudTrail", azure: "Azure Activity Log", gcp: "Google Cloud audit log" };

export interface HistoryEvent extends NormalizedChangeEvent { source: HistorySource }

export interface ParsedHistory {
  events: HistoryEvent[];
  /** Records that were reads, failed calls or not attributable: not changes. */
  notChanges: number;
  /** Changes made by the cloud provider's own services (AWS service principals), kept out of the count. */
  providerService: number;
  truncated: boolean;
  /** Set when nothing in the text looks like an audit log export. */
  error: "empty" | "not_json" | "no_records" | null;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function recordsOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const o = obj(value);
  if (Array.isArray(o.Events)) return o.Events; // aws cloudtrail lookup-events
  if (Array.isArray(o.Records)) return o.Records; // a CloudTrail log file
  if (Array.isArray(o.value)) return o.value; // Azure REST list
  if (Array.isArray(o.entries)) return o.entries; // Cloud Logging REST entries:list
  return Object.keys(o).length ? [o] : [];
}

function unwrap(record: unknown): Record<string, unknown> {
  const r = obj(record);
  // lookup-events keeps the full record as a JSON string.
  if (typeof r.CloudTrailEvent === "string") { try { return obj(JSON.parse(r.CloudTrailEvent)); } catch { return {}; } }
  return r;
}

function providerOf(r: Record<string, unknown>): ObservedProvider | null {
  if (r.eventID !== undefined && r.eventName !== undefined) return "aws_cloudtrail";
  if (r.protoPayload !== undefined) return "gcp_audit";
  if (r.operationName !== undefined && (r.eventDataId !== undefined || r.resourceId !== undefined)) return "azure_activity";
  return null;
}

function parseText(text: string): unknown[] | null {
  try { return recordsOf(JSON.parse(text)); } catch { /* maybe one JSON record per line */ }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: unknown[] = [];
  for (const line of lines) { try { out.push(...recordsOf(JSON.parse(line))); } catch { return null; } }
  return out;
}

/** Reads AWS lookup-events output, a CloudTrail log file, `az monitor activity-log list` or `gcloud logging read` JSON. */
export function parseAuditExport(text: string): ParsedHistory {
  const empty: ParsedHistory = { events: [], notChanges: 0, providerService: 0, truncated: false, error: null };
  if (!text.trim()) return { ...empty, error: "empty" };
  const records = parseText(text);
  if (records === null) return { ...empty, error: "not_json" };
  const seen = new Set<string>();
  const events: HistoryEvent[] = [];
  let notChanges = 0; let providerService = 0; let truncated = false; let recognized = 0;
  for (const raw of records) {
    const r = unwrap(raw);
    const provider = providerOf(r);
    if (!provider) continue;
    recognized++;
    const source = SOURCE_OF[provider]!;
    if (provider === "aws_cloudtrail" && obj(r.userIdentity).type === "AWSService") {
      if (r.readOnly !== true && !r.errorCode) providerService++;
      continue;
    }
    const e = normalizeEvent(provider, r);
    if (!e) { notChanges++; continue; }
    const key = `${provider}:${e.eventId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (events.length >= HISTORY_MAX_EVENTS) { truncated = true; continue; }
    events.push({ ...e, source });
  }
  if (recognized === 0) return { ...empty, error: "no_records" };
  events.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  return { events, notChanges, providerService, truncated, error: null };
}

/**
 * The name a person marks as "our pipeline" for an actor. An AWS role session is named by its role, so
 * marking one pipeline run marks every run of that role; anything else is the whole identity.
 */
export function pipelineKeyFor(actor: string): string {
  const role = /assumed-role\/([^/]+)\//i.exec(actor);
  return role ? role[1] : actor;
}

/** An actor is the pipeline when it is a named identity, or a role or principal named inside its path. */
export function isPipelineActor(actor: string, pipeline: readonly string[]): boolean {
  const a = actor.toLowerCase();
  return pipeline.some((raw) => {
    const n = raw.trim().toLowerCase();
    if (!n) return false;
    if (a === n) return true;
    return a.split(/[/:@]/).includes(n);
  });
}

export type SensitiveKind = "audit_trail" | "access" | "network" | "deletion";
export const SENSITIVE_LABEL: Record<SensitiveKind, string> = {
  audit_trail: "turned off or changed audit logging",
  access: "changed who can access what",
  network: "changed network or firewall rules",
  deletion: "deleted something",
};

/** The kind of risk an action carries, most serious first; null for an ordinary change. */
export function sensitiveKind(action: string): SensitiveKind | null {
  const a = action.toLowerCase();
  if (/(stoplogging|deletetrail|updatetrail|puteventselectors|deleteflowlogs|diagnosticsettings\/delete|logging\.sinks\.delete|sinks\.update)/.test(a)) return "audit_trail";
  if (/(iam|policy|role|permission|accesskey|loginprofile|password|kms|secret|vault|keys\/|setiampolicy|publicaccessblock|bucketacl|grant)/.test(a)) return "access";
  if (/(securitygroup|ingress|egress|firewall|networksecuritygroup|routetable|vpc|subnet|natgateway|internetgateway|peering)/.test(a)) return "network";
  if (/(delete|terminate|remove|destroy)/.test(a) && !/tag/.test(a)) return "deletion";
  return null;
}

export interface HistoryActor { actor: string; pipelineKey: string; count: number; sensitive: number; isPipeline: boolean; lastAt: Date }
export interface HistoryFinding { event: HistoryEvent; kind: SensitiveKind }

export interface HistorySummary {
  total: number;
  outside: number;
  byPipeline: number;
  firstAt: Date | null;
  lastAt: Date | null;
  days: number;
  sources: HistorySource[];
  accounts: string[];
  outsideIdentities: number;
  /** Changes outside the pipeline that touched audit logging, access, network or deleted something. */
  sensitiveOutside: number;
  actors: HistoryActor[];
  findings: HistoryFinding[];
  headline: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function summarizeHistory(events: readonly HistoryEvent[], pipeline: readonly string[]): HistorySummary {
  const byActor = new Map<string, HistoryActor>();
  const findings: HistoryFinding[] = [];
  let outside = 0; let sensitiveOutside = 0;
  const sources = new Set<HistorySource>(); const accounts = new Set<string>();
  let first: number | null = null; let last: number | null = null;
  for (const e of events) {
    sources.add(e.source); accounts.add(e.scope);
    const t = e.occurredAt.getTime();
    first = first === null ? t : Math.min(first, t); last = last === null ? t : Math.max(last, t);
    const isPipeline = isPipelineActor(e.actor, pipeline);
    const kind = sensitiveKind(e.action);
    if (!isPipeline) {
      outside++;
      if (kind) { sensitiveOutside++; findings.push({ event: e, kind }); }
    }
    // Pipeline runs collapse into their role (one row for every run); people stay one row each.
    const key = pipelineKeyFor(e.actor);
    const group = isPipeline ? `pipeline:${key}` : e.actor;
    const row = byActor.get(group) ?? { actor: isPipeline ? key : e.actor, pipelineKey: key, count: 0, sensitive: 0, isPipeline, lastAt: e.occurredAt };
    row.count++;
    if (kind) row.sensitive++;
    if (e.occurredAt > row.lastAt) row.lastAt = e.occurredAt;
    byActor.set(group, row);
  }
  const rank: Record<SensitiveKind, number> = { audit_trail: 0, access: 1, network: 2, deletion: 3 };
  findings.sort((a, b) => rank[a.kind] - rank[b.kind] || b.event.occurredAt.getTime() - a.event.occurredAt.getTime());
  const actors = [...byActor.values()].sort((a, b) => Number(a.isPipeline) - Number(b.isPipeline) || b.sensitive - a.sensitive || b.count - a.count);
  const outsideIdentities = actors.filter((a) => !a.isPipeline).length;
  const days = first !== null && last !== null ? Math.max(1, Math.ceil((last - first) / 86_400_000)) : 0;
  const total = events.length;
  const span = days === 1 ? "one day" : `these ${days.toLocaleString("en-US")} days`;
  let headline: string;
  if (total === 0) headline = "No changes found in this file.";
  else if (outside === 0) headline = `All ${plural(total, "change")} in ${span} were made by the pipeline identities you named.`;
  else headline = `${plural(outside, "change")} of ${total.toLocaleString("en-US")} in ${span} ${outside === 1 ? "was" : "were"} made outside your pipeline, by ${plural(outsideIdentities, "identity", "identities")}.`;
  return { total, outside, byPipeline: total - outside, firstAt: first === null ? null : new Date(first), lastAt: last === null ? null : new Date(last), days, sources: [...sources], accounts: [...accounts], outsideIdentities, sensitiveOutside, actors, findings, headline };
}

const csvCell = (s: string) => (/[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"` : s);

/** Every change in the file, with who made it and whether it was the pipeline: a list to hand an auditor. */
export function historyCsv(events: readonly HistoryEvent[], pipeline: readonly string[]): string {
  const head = ["occurred_at_utc", "source", "account", "made_by", "identity", "action", "resource", "risk"];
  const rows = events.map((e) => {
    const kind = sensitiveKind(e.action);
    return [e.occurredAt.toISOString(), HISTORY_SOURCE_LABEL[e.source], e.scope, isPipelineActor(e.actor, pipeline) ? "pipeline" : "outside pipeline", e.actor, e.action, e.resource, kind ? SENSITIVE_LABEL[kind] : ""].map(csvCell).join(",");
  });
  return [head.join(","), ...rows].join("\n") + "\n";
}

/** The read-only command for each cloud, with the start date filled in. Each only reads the audit log. */
export function historyCommands(now: Date): Record<HistorySource, { command: string; note: string }> {
  const start = new Date(now.getTime() - HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10);
  return {
    aws: {
      command: `aws cloudtrail lookup-events --lookup-attributes AttributeKey=ReadOnly,AttributeValue=false --start-time ${start} --max-items 20000 --output json > v19-check.json`,
      note: "Needs cloudtrail:LookupEvents (the ReadOnlyAccess policy has it). Run it once per region you use; IAM and other global changes are in us-east-1. CloudTrail keeps 90 days here.",
    },
    azure: {
      command: "az monitor activity-log list --offset 90d --max-events 20000 --output json > v19-check.json",
      note: "Needs the Reader role on the subscription. Run it for each subscription (az account set). The Activity Log keeps 90 days.",
    },
    gcp: {
      command: `gcloud logging read 'logName:"cloudaudit.googleapis.com%2Factivity"' --project=YOUR_PROJECT --freshness=${HISTORY_DAYS}d --limit=20000 --format=json > v19-check.json`,
      note: "Needs the Logs Viewer role. Admin Activity logs are kept for 400 days; this reads the last 90.",
    },
  };
}

/** A clearly fake AWS export for "Try it with sample data", spread over the last 90 days. */
export function sampleHistoryExport(now: Date): string {
  const acct = "111122223333";
  const deployer = `arn:aws:sts::${acct}:assumed-role/github-deploy/run-`;
  const people: Array<[string, string, string]> = [
    [`arn:aws:sts::${acct}:assumed-role/AWSReservedSSO_Admin/sample.engineer@example.com`, "ec2.amazonaws.com", "AuthorizeSecurityGroupIngress"],
    [`arn:aws:sts::${acct}:assumed-role/AWSReservedSSO_Admin/sample.engineer@example.com`, "lambda.amazonaws.com", "UpdateFunctionConfiguration20150331v2"],
    [`arn:aws:iam::${acct}:user/sample.contractor`, "iam.amazonaws.com", "AttachRolePolicy"],
    [`arn:aws:iam::${acct}:user/sample.contractor`, "s3.amazonaws.com", "PutBucketPolicy"],
    [`arn:aws:sts::${acct}:assumed-role/AWSReservedSSO_Admin/sample.analyst@example.com`, "rds.amazonaws.com", "ModifyDBInstance"],
    [`arn:aws:sts::${acct}:assumed-role/AWSReservedSSO_Admin/sample.analyst@example.com`, "cloudtrail.amazonaws.com", "StopLogging"],
    [`arn:aws:sts::${acct}:assumed-role/ops-hotfix/sample.oncall@example.com`, "ecs.amazonaws.com", "UpdateService"],
  ];
  const events: unknown[] = [];
  const at = (daysAgo: number, h: number) => new Date(now.getTime() - daysAgo * 86_400_000 - h * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  let n = 0;
  for (let d = 1; d < HISTORY_DAYS; d += 2) {
    for (const [src, name] of [["ecs.amazonaws.com", "UpdateService"], ["ecs.amazonaws.com", "RegisterTaskDefinition"]]) {
      n++;
      events.push({ CloudTrailEvent: JSON.stringify({ eventID: `sample-${n}`, eventTime: at(d, 3), eventSource: src, eventName: name, recipientAccountId: acct, readOnly: false, userIdentity: { type: "AssumedRole", arn: `${deployer}${n}` }, resources: [{ ARN: `arn:aws:ecs:us-east-1:${acct}:service/prod/payments-api` }] }) });
    }
  }
  people.forEach(([arn, src, name], i) => {
    for (let k = 0; k <= i % 3; k++) {
      n++;
      events.push({ CloudTrailEvent: JSON.stringify({ eventID: `sample-${n}`, eventTime: at(5 + i * 11 + k * 3, 14), eventSource: src, eventName: name, recipientAccountId: acct, readOnly: false, userIdentity: { type: arn.includes(":user/") ? "IAMUser" : "AssumedRole", arn }, resources: [] }) });
    }
  });
  return JSON.stringify({ Events: events });
}

/** The identity a sample file treats as its pipeline, so "Try it with sample data" starts filled in. */
export const SAMPLE_PIPELINE = "github-deploy";

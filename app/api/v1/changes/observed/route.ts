/**
 * POST /api/v1/changes/observed — deliver audit-log records so V19 can flag production changes that
 * bypassed it. Body: { provider: "aws_cloudtrail" | "azure_activity" | "gcp_audit" | "kubernetes_audit" | "launchdarkly_audit" | "cloudflare_audit" | "github_audit",
 * records: [native records, up to 500], cluster? (Kubernetes only) }. Point an EventBridge rule, Azure
 * diagnostic setting, GCP log sink or Kubernetes audit webhook at it through a small forwarder.
 * Environments opt in with `cloud:aws-<account>`, `cloud:azure-<subscription>`, `cloud:gcp-<project>` or
 * `cloud:k8s-<cluster>`, `cloud:ld-<project>-<environment>` (LaunchDarkly) or `cloud:gh-<GitHub org>` tags, and name their deployment identities with `deployer:<name>` tags.
 * Reads and failed calls are ignored; re-delivery is safe.
 *
 * A Kubernetes audit webhook can post straight here with no forwarder: point its kubeconfig server at
 * `/api/v1/changes/observed?provider=kubernetes_audit&cluster=<name>` with the API key as the user token;
 * the native `{ kind: "EventList", items: [...] }` batch is accepted as the records.
 *
 * An Azure Event Grid subscription (Event Grid schema, Azure subscription system topic, Authorization header
 * as a secret delivery property) can also post straight here. Its validation handshake
 * (`aeg-event-type: SubscriptionValidation`) is answered with the code it sent and nothing else; event
 * batches (`aeg-event-type: Notification`) are read as azure_activity records.
 *
 * A Cloudflare Logpush job (audit_logs_v2 or audit_logs dataset, HTTP destination) can also post straight here:
 * `/api/v1/changes/observed?provider=cloudflare_audit&account=<account id>&header_Authorization=Bearer%20<key>`.
 * Its gzipped NDJSON batches are read as cloudflare_audit records, records for another account are refused,
 * and the validation upload Cloudflare sends when the job is created (`{"content":"tests"}`) is accepted.
 *
 * GET /api/v1/changes/observed?unexplained=true&limit= — observed changes, newest first, with counts.
 * Auth: Bearer API key with `change:observe`.
 */
import { gunzipSync } from "node:zlib";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { OBSERVED_PROVIDERS, eventGridToActivityRecord } from "@/lib/changes/observedChange";
import { ingestObservedChanges } from "@/lib/changes/observedChangeStore";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  provider: z.enum(OBSERVED_PROVIDERS),
  records: z.array(z.unknown()).min(1).max(500),
  cluster: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,59}$/).optional(),
}).strict().refine((b) => b.provider !== "kubernetes_audit" || !!b.cluster, { message: "cluster is required for kubernetes_audit", path: ["cluster"] });

/** A Kubernetes audit webhook batch (EventList) becomes the standard body when the URL names the provider and cluster. */
function fromNativeBatch(value: unknown, params: URLSearchParams): unknown {
  const v = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!v || v.kind !== "EventList" || params.get("provider") !== "kubernetes_audit") return value;
  const cluster = params.get("cluster");
  return { provider: "kubernetes_audit", records: Array.isArray(v.items) ? v.items : [], ...(cluster ? { cluster } : {}) };
}

/** Event Grid's subscription validation: echo the code it sent. It reveals nothing and reads no data. */
async function eventGridValidation(req: NextRequest): Promise<NextResponse> {
  const body = await readJson(req, 64 * 1024);
  if (body instanceof NextResponse) return body;
  const first = Array.isArray(body.value) ? (body.value[0] as Record<string, unknown> | undefined) : undefined;
  const data = first && typeof first.data === "object" && first.data ? (first.data as Record<string, unknown>) : {};
  const code = typeof data.validationCode === "string" ? data.validationCode : "";
  if (first?.eventType !== "Microsoft.EventGrid.SubscriptionValidationEvent" || !/^[A-Za-z0-9-]{1,128}$/.test(code)) {
    return NextResponse.json({ ok: false, error: "invalid_validation_event" }, { status: 400, headers: noStore });
  }
  return NextResponse.json({ validationResponse: code }, { headers: noStore });
}

/** Largest Cloudflare batch accepted, compressed and after decompression. */
const CLOUDFLARE_MAX_COMPRESSED = 8 * 1024 * 1024;
const CLOUDFLARE_MAX_DECOMPRESSED = 32 * 1024 * 1024;
const INGEST_CHUNK = 500;

/** A Cloudflare Logpush HTTP delivery: gzipped (or plain) NDJSON audit log records for one account. */
async function cloudflareLogpush(req: NextRequest, organizationId: string, account: string | null): Promise<NextResponse> {
  if (!account || !/^[0-9a-f]{32}$/i.test(account)) return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["account: the Cloudflare account id (32 hex characters) is required"] }, { status: 422, headers: noStore });
  const raw = Buffer.from(await req.arrayBuffer());
  if (raw.length > CLOUDFLARE_MAX_COMPRESSED) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let text: string;
  try {
    text = (raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw, { maxOutputLength: CLOUDFLARE_MAX_DECOMPRESSED }) : raw).toString("utf8");
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["body: not gzip or larger than the limit once decompressed"] }, { status: 400, headers: noStore });
  }
  if (text.length > CLOUDFLARE_MAX_DECOMPRESSED) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const records: Record<string, unknown>[] = [];
  let invalid = 0;
  for (const line of lines) {
    try {
      const v = JSON.parse(line) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) records.push(v as Record<string, unknown>); else invalid += 1;
    } catch { invalid += 1; }
  }
  // The upload Cloudflare sends to check the destination when a job is created.
  if (records.length === 1 && records[0].content === "tests" && Object.keys(records[0]).length === 1) return NextResponse.json({ ok: true, data: { validation: true } }, { headers: noStore });
  if (records.length === 0) return NextResponse.json({ ok: false, error: "invalid_payload", issues: ["body: no NDJSON records"] }, { status: 400, headers: noStore });
  const own = account.toLowerCase();
  // The older audit_logs dataset has no account id: the URL names it. A record for another account is refused.
  const mine = records.map((r) => (typeof r.AccountID === "string" && r.AccountID ? r : { ...r, AccountID: own })).filter((r) => String(r.AccountID).toLowerCase() === own);
  const summary = { received: records.length, otherAccount: records.length - mine.length, unreadable: invalid, changes: 0, ignored: 0, unwatched: 0, duplicates: 0, explained: 0, unexplained: 0, unexplainedIds: [] as string[] };
  for (let i = 0; i < mine.length; i += INGEST_CHUNK) {
    const result = await ingestObservedChanges({ organizationId, provider: "cloudflare_audit", records: mine.slice(i, i + INGEST_CHUNK), now: new Date() });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 503, headers: noStore });
    const r = result.summary;
    summary.changes += r.changes; summary.ignored += r.ignored; summary.unwatched += r.unwatched; summary.duplicates += r.duplicates;
    summary.explained += r.explained; summary.unexplained += r.unexplained; summary.unexplainedIds.push(...r.unexplainedIds);
  }
  return NextResponse.json({ ok: true, data: summary }, { headers: noStore });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const params = new URL(req.url).searchParams;
  if (params.get("provider") === "cloudflare_audit") {
    const cfAuth = await changeApiAuth(req, "change:observe", "POST /api/v1/changes/observed");
    if (cfAuth instanceof NextResponse) return cfAuth;
    return cloudflareLogpush(req, cfAuth.organizationId, params.get("account"));
  }
  const eventGridType = req.headers.get("aeg-event-type")?.toLowerCase();
  if (eventGridType === "subscriptionvalidation") return eventGridValidation(req);
  const auth = await changeApiAuth(req, "change:observe", "POST /api/v1/changes/observed");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, 2 * 1024 * 1024);
  if (body instanceof NextResponse) return body;
  const native = eventGridType === "notification" && Array.isArray(body.value)
    ? { provider: "azure_activity", records: body.value.map(eventGridToActivityRecord).filter((r): r is Record<string, unknown> => r !== null) }
    : fromNativeBatch(body.value, params);
  if (eventGridType === "notification" && Array.isArray(body.value) && (native as { records: unknown[] }).records.length === 0) {
    // A batch of only failures or cancels: nothing changed, and Event Grid must not retry it.
    return NextResponse.json({ ok: true, data: { received: body.value.length, changes: 0 } }, { headers: noStore });
  }
  const parsed = bodySchema.safeParse(native);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const result = await ingestObservedChanges({ organizationId: auth.organizationId, provider: parsed.data.provider, records: parsed.data.records, ...(parsed.data.cluster ? { cluster: parsed.data.cluster } : {}), now: new Date() });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: result.summary }, { headers: noStore });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "change:observe", "GET /api/v1/changes/observed");
  if (auth instanceof NextResponse) return auth;
  const url = new URL(req.url);
  const onlyUnexplained = url.searchParams.get("unexplained") === "true";
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 200);
  try {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [rows, unexplained30d, total30d] = await Promise.all([
      prisma.observedChange.findMany({ where: { organizationId: auth.organizationId, ...(onlyUnexplained ? { explained: false } : {}) }, orderBy: { occurredAt: "desc" }, take: limit, select: { id: true, provider: true, environmentId: true, actor: true, action: true, resource: true, occurredAt: true, explained: true, explainedBy: true, explainedById: true, reason: true, acknowledgedAt: true } }),
      prisma.observedChange.count({ where: { organizationId: auth.organizationId, explained: false, occurredAt: { gte: since } } }),
      prisma.observedChange.count({ where: { organizationId: auth.organizationId, occurredAt: { gte: since } } }),
    ]);
    return NextResponse.json({ ok: true, data: { last30Days: { observed: total30d, unexplained: unexplained30d }, changes: rows.map((r) => ({ ...r, occurredAt: r.occurredAt.toISOString(), acknowledgedAt: r.acknowledgedAt?.toISOString() ?? null })) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "changes_unavailable" }, { status: 503, headers: noStore });
  }
}

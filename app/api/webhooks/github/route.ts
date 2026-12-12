/**
 * POST /api/webhooks/github — Phase 497.
 *
 * Verifies X-Hub-Signature-256 against GITHUB_WEBHOOK_SECRET, then
 * idempotently dispatches the parsed payload via the pure responder.
 */

import { NextResponse, after, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import {
  verifyGitHubSignature,
  dispatchGitHubWebhook,
  type GithubWebhookRepo,
} from "@/lib/releaseops/githubWebhookResponder";
import { fireGitDeployTriggersForDelivery } from "@/lib/releaseops/gitDeployTriggersServer";
import { handlePreviewDeliveryNow } from "@/lib/releaseops/previewEnvironmentsServer";
import { handleHostingBranchPreviewDelivery, handleHostingPreviewDelivery } from "@/lib/hosting/hostingApps";
import { handleHostingPushDelivery } from "@/lib/hosting/hostingOpsStore";
import { checkEventSha, handleHostingCheckDelivery } from "@/lib/hosting/hostingCheckGateStore";
import { recheckHandoffsForCommit } from "@/lib/approvalHandoff/handoffServer";
import { handleAutoCancelDelivery } from "@/lib/pipelineRuns/pipelineSpeedReader";
import { handleGithubMergeCheckDelivery } from "@/lib/connectors/github/githubMergeCheckRun";
import { purgeInstallationTokenCache } from "@/lib/connectors/github/githubAppAuth";
import { mergeCheckTarget } from "@/lib/connectors/github/githubMergeCheckWebhook";
import { ciTarget } from "@/lib/ci/ciKernel";
import { enqueueCiForDelivery } from "@/lib/ci/ciJobs";
import { handleLaneProtectionRequest, handleLaneWorkflowRunCompleted } from "@/lib/deployLanes/laneStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest): Promise<Response> {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[GitHub Webhook] GITHUB_WEBHOOK_SECRET not set");
    return NextResponse.json({ ok: false, error: "webhook_not_configured" }, { status: 500 });
  }

  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }

  const sigCheck = verifyGitHubSignature(raw, req.headers.get("x-hub-signature-256"), secret);
  if (!sigCheck.ok) {
    return NextResponse.json({ ok: false, error: "invalid_signature", hint: sigCheck.reason }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const deliveryId = req.headers.get("x-github-delivery") ?? "";
  const eventKind = req.headers.get("x-github-event") ?? "";

  if (eventKind === "installation") await recordInstallationLifecycle(payload);

  const r = await dispatchGitHubWebhook(
    prisma as unknown as GithubWebhookRepo,
    { deliveryId, eventKind, payload },
  );
  // Git triggers run after GitHub has its answer, and only on a first delivery: a redelivery is ignored
  // here, and each trigger's per-commit idempotency key stops it deploying twice anyway.
  if (r.body.ok && r.body.data && !r.body.data.idempotent && r.body.data.outcome === "accepted" && (eventKind === "push" || eventKind === "workflow_run")) {
    try {
      after(async () => {
        try { await fireGitDeployTriggersForDelivery(eventKind, payload); } catch { /* recorded per trigger */ }
        // V19 Hosting Git auto-deploy: a push to an environment's auto-deploy branch deploys it through every gate.
        if (eventKind === "push") { try { await handleHostingPushDelivery(eventKind, payload); } catch { /* recorded per environment */ } }
        // V19 Hosting branch previews: a push to a chosen branch builds (or, deleted, removes) its preview.
        if (eventKind === "push") { try { await handleHostingBranchPreviewDelivery(eventKind, payload); } catch { /* audited per app */ } }
        // Pipeline speed: cancel runs a newer run replaced, for repositories that switched it on.
        if (eventKind === "workflow_run") { try { await handleAutoCancelDelivery(eventKind, payload); } catch { /* audited per run */ } }
        // Deploy lanes: a finished run frees the environment it held, and the next deploy in line goes.
        if (eventKind === "workflow_run") { try { await handleLaneWorkflowRunCompleted(payload); } catch { /* the every-minute sweep frees it at the hold limit */ } }
      });
    } catch (err) {
      console.error("[GitHub Webhook] Git triggers could not be scheduled:", err instanceof Error ? err.name : "unknown");
    }
  }
  // Deploy lanes: a run held by the V19 protection rule joins its environment's line (first delivery only;
  // a redelivery of the same run never takes a second place).
  if (r.body.ok && r.body.data && !r.body.data.idempotent && r.body.data.outcome === "accepted" && eventKind === "deployment_protection_rule") {
    try {
      after(async () => { try { await handleLaneProtectionRequest(payload); } catch { /* the run waits on the run map as before */ } });
    } catch (err) {
      console.error("[GitHub Webhook] deploy lane could not be scheduled:", err instanceof Error ? err.name : "unknown");
    }
  }
  // Preview environments react to pull requests the same way: after the answer, first delivery only.
  if (r.body.ok && r.body.data && !r.body.data.idempotent && r.body.data.outcome === "accepted" && eventKind === "pull_request") {
    try {
      after(async () => {
        try { await handlePreviewDeliveryNow(eventKind, payload); } catch { /* recorded per preview */ }
        // V19 Hosting previews: each same-repository pull request of a hosted app gets its own URL.
        try { await handleHostingPreviewDelivery(eventKind, payload); } catch { /* recorded per app */ }
      });
    } catch (err) {
      console.error("[GitHub Webhook] preview environments could not be scheduled:", err instanceof Error ? err.name : "unknown");
    }
  }
  // V19 merge check: a pull request, review or finished check re-checks that pull request after the answer.
  // Runs on every verified delivery (re-checking is harmless); V19's own status never triggers it.
  if (r.status < 500 && mergeCheckTarget(eventKind, payload)) {
    try {
      after(async () => { try { await handleGithubMergeCheckDelivery(eventKind, payload); } catch { /* the 5-minute run catches up */ } });
    } catch (err) {
      console.error("[GitHub Webhook] merge check could not be scheduled:", err instanceof Error ? err.name : "unknown");
    }
  }
  // V19 Hosting "Wait for checks": a finished check or status on a commit an environment waits on deploys or holds it.
  if (r.status < 500 && process.env.V19_HOSTING_WAIT_CHECKS !== "off" && checkEventSha(eventKind, payload)) {
    try {
      after(async () => { try { await handleHostingCheckDelivery(eventKind, payload); } catch { /* the 5-minute run catches up */ } });
    } catch (err) {
      console.error("[GitHub Webhook] hosting check gate could not be scheduled:", err instanceof Error ? err.name : "unknown");
    }
  }
  // Agent hand-offs: a finished check on a commit a handed-over deploy waits on is rechecked now, not in 5 minutes.
  const handoffSha = r.status < 500 && process.env.V19_APPROVAL_HANDOFFS !== "off" ? checkEventSha(eventKind, payload) : null;
  if (handoffSha) {
    try {
      after(async () => { try { await recheckHandoffsForCommit(handoffSha); } catch { /* the 5-minute run catches up */ } });
    } catch (err) {
      console.error("[GitHub Webhook] hand-off recheck could not be scheduled:", err instanceof Error ? err.name : "unknown");
    }
  }
  // V19 Runner: a new pull request head (same repository only) or a push to the default branch queues a test job
  // in workspaces that switched a runner on and whose repository has .v19/ci.json at that commit.
  if (r.status < 500 && ciTarget(eventKind, payload)) {
    try {
      after(async () => { try { await enqueueCiForDelivery(eventKind, payload); } catch { /* best-effort */ } });
    } catch (err) {
      console.error("[GitHub Webhook] test job could not be scheduled:", err instanceof Error ? err.name : "unknown");
    }
  }
  return NextResponse.json(r.body, { status: r.status });
}

/**
 * Keeps a workspace's GitHub connection truthful when the App is removed or
 * suspended on GitHub, so V19 stops showing it as connected. Best-effort: the
 * delivery is still acknowledged if this write fails.
 */
async function recordInstallationLifecycle(payload: unknown): Promise<void> {
  const p = payload && typeof payload === "object" ? payload as { action?: unknown; installation?: { id?: unknown } } : {};
  const id = p.installation?.id;
  const installationId = typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : null;
  if (!installationId) return;
  // A permission the owner just accepted (for example Commit statuses) isn't in tokens minted before it.
  if (p.action === "new_permissions_accepted") { purgeInstallationTokenCache(Number(installationId)); return; }
  const now = new Date();
  const data =
    p.action === "deleted" ? { status: "revoked", revokedAt: now }
    : p.action === "suspend" ? { status: "suspended", suspendedAt: now }
    : p.action === "unsuspend" ? { status: "active", suspendedAt: null }
    : null;
  if (!data) return;
  try {
    await prisma.gitHubInstallation.updateMany({
      where: { githubInstallationId: installationId, revokedAt: null },
      data,
    });
  } catch (err) {
    console.error("[GitHub Webhook] installation lifecycle update failed (best-effort):", err instanceof Error ? err.name : "unknown");
  }
}

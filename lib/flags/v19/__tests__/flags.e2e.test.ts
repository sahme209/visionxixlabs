/**
 * V19 Flags end to end against a real PostgreSQL database and the real change intake, approvals and
 * freeze rules (no mocks). Runs only when V19_FLAGS_E2E_DATABASE_URL points at a throwaway database whose
 * schema matches prisma/schema.prisma (e.g. `prisma db push` into a fresh local database):
 *   V19_FLAGS_E2E_DATABASE_URL=postgresql://... npx vitest run lib/flags/v19/__tests__/flags.e2e.test.ts
 */
import { describe, expect, it, beforeAll } from "vitest";

const url = process.env.V19_FLAGS_E2E_DATABASE_URL;

describe.skipIf(!url)("V19 Flags end to end (real database)", () => {
  // Imported lazily so DATABASE_URL is set before the Prisma client is created.
  let m: {
    prisma: typeof import("@/lib/db").prisma;
    store: typeof import("../flagStore");
    hook: typeof import("../watchHook");
    bridge: typeof import("../watchBridge");
    kernel: typeof import("../flagKernel");
    decide: typeof import("@/lib/releaseops/decideDeployApproval").decideDeployApproval;
    setApprovals: typeof import("@/lib/releaseops/setEnvironmentApprovals").setEnvironmentApprovals;
  };
  const org = `ws_e2e_flags_${Date.now().toString(36)}`;
  const owner = { organizationId: org, userId: `${org}_owner`, canChange: true };
  const admin = `${org}_admin`;
  let prodId = "";
  let devId = "";
  const t0 = new Date();
  const at = (min: number) => new Date(t0.getTime() + min * 60_000);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const db = await import("@/lib/db");
    m = {
      prisma: db.prisma,
      store: await import("../flagStore"),
      hook: await import("../watchHook"),
      bridge: await import("../watchBridge"),
      kernel: await import("../flagKernel"),
      decide: (await import("@/lib/releaseops/decideDeployApproval")).decideDeployApproval,
      setApprovals: (await import("@/lib/releaseops/setEnvironmentApprovals")).setEnvironmentApprovals,
    };
    const p = m.prisma;
    for (const [id, role] of [[owner.userId, "owner"], [admin, "admin"]] as const) {
      await p.user.create({ data: { id, email: `${id}@example.test`, name: role } });
      await p.orgMembership.create({ data: { organizationId: org, userId: id, role, acceptedAt: new Date() } });
    }
    devId = (await p.environment.create({ data: { organizationId: org, slug: "dev", name: "Development", tier: "dev" } })).id;
    const prod = await p.environment.create({ data: { organizationId: org, slug: "production", name: "Production", tier: "prod" } });
    prodId = prod.id;
    await p.$transaction((tx) => m.setApprovals(tx as never, { organizationId: org, environmentId: prod.id, level: 1, actorId: owner.userId }));
  }, 60_000);

  const served = async (env: string, key = "new-checkout") => (await m.store.readServedFlags(org, env))!.flags.find((f) => f.key === key)!;
  const flipOf = (id: string) => m.prisma.v19FlagFlip.findFirstOrThrow({ where: { id } });

  it("creates a flag that starts off everywhere, with the off state recorded as applied", async () => {
    const r = await m.store.createFlag(owner, { key: "new-checkout", name: "New checkout" });
    expect(r.ok).toBe(true);
    expect((await served("production")).state.enabled).toBe(false);
    const baseline = await m.prisma.governedChange.findMany({ where: { organizationId: org, target: "flag:new-checkout" } });
    expect(baseline.map((b) => b.status)).toEqual(["applied", "applied"]);
    // Read-only roles can't create or change flags.
    expect(await m.store.createFlag({ ...owner, canChange: false }, { key: "x", name: "X" })).toMatchObject({ ok: false, error: "flag_change_role_required" });
  });

  it("turns on in development at once (no approval rule there)", async () => {
    const r = await m.store.requestFlip(owner, { flagKey: "new-checkout", environment: "dev", enabled: true, reason: "Try the new checkout in dev" }, at(0));
    expect(r.ok && r.value.status).toBe("applied");
    const f = await served("dev");
    expect(m.kernel.evaluateFlag(f, {})).toMatchObject({ ok: true, value: true, reason: "STATIC" });
  });

  let prodFlip = "";
  it("in production waits for a second person, then rolls out 10% → 50% under one approval", async () => {
    const r = await m.store.requestFlip(owner, { flagKey: "new-checkout", environment: "production", enabled: true, steps: [10, 50, 100], stepMinutes: 15, reason: "Launch the new checkout, PAY-212" }, at(0));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    prodFlip = r.value.id;
    expect(r.value.status).toBe("awaiting_approval");
    expect(r.value.approvalRequestId).toBeTruthy();
    expect((await served("production")).state.enabled).toBe(false);

    // Nothing moves before someone approves.
    await m.store.tickFlags(at(1));
    expect((await flipOf(prodFlip)).currentStep).toBe(-1);

    // The requester can't approve their own change; a different admin can.
    const self = await m.decide({ organizationId: org, userId: owner.userId, roles: ["owner"], id: r.value.approvalRequestId!, decision: "approve", note: "Reviewed the checkout launch plan" });
    expect(self.ok).toBe(false);
    const ok = await m.decide({ organizationId: org, userId: admin, roles: ["admin"], id: r.value.approvalRequestId!, decision: "approve", note: "Reviewed the checkout launch plan" });
    expect(ok.ok).toBe(true);

    await m.store.tickFlags(at(2));
    let flip = await flipOf(prodFlip);
    expect(flip.currentStep).toBe(0);
    expect(flip.status).toBe("rolling_out");
    const f10 = await served("production");
    expect(f10.state.rolloutPercent).toBe(10);
    // About 10% of users get it, deterministically; no targeting key means no guess.
    const users = Array.from({ length: 4000 }, (_, i) => `user-${i}`);
    const on10 = new Set(users.filter((u) => (m.kernel.evaluateFlag(f10, { targetingKey: u }) as { value?: unknown }).value === true));
    expect(on10.size).toBeGreaterThan(300);
    expect(on10.size).toBeLessThan(500);
    expect(m.kernel.evaluateFlag(f10, {})).toMatchObject({ ok: false, errorCode: "TARGETING_KEY_MISSING" });

    // The next step waits for its time, then goes out with no new approval request.
    await m.store.tickFlags(at(10));
    expect((await flipOf(prodFlip)).currentStep).toBe(0);
    const requestsBefore = await m.prisma.deployApprovalRequest.count({ where: { organizationId: org } });
    await m.store.tickFlags(at(18));
    flip = await flipOf(prodFlip);
    expect(flip.currentStep).toBe(1);
    expect(await m.prisma.deployApprovalRequest.count({ where: { organizationId: org } })).toBe(requestsBefore);
    const f50 = await served("production");
    expect(f50.state.rolloutPercent).toBe(50);
    // Widening keeps everyone who already had it.
    for (const u of on10) expect((m.kernel.evaluateFlag(f50, { targetingKey: u }) as { value?: unknown }).value).toBe(true);
  });

  it("holds the next step during a freeze instead of failing it", async () => {
    await m.prisma.environment.update({ where: { id: prodId }, data: { changeWindowRuleJson: { freezes: [{ startUtc: at(30).toISOString(), endUtc: at(60).toISOString(), reason: "Launch day freeze" }] } } });
    await m.store.tickFlags(at(40));
    const flip = await flipOf(prodFlip);
    expect(flip.currentStep).toBe(1);
    expect(flip.status).toBe("rolling_out");
    expect(flip.holdReason).toMatch(/freeze/i);
    expect((await served("production")).state.rolloutPercent).toBe(50);
    await m.prisma.environment.update({ where: { id: prodId }, data: { changeWindowRuleJson: { freezes: [] } } });
  });

  it("an unhealthy signal returns the flag to off on its own and halts the rollout", async () => {
    const r = await m.hook.handleHealthSignal({ organizationId: org, environmentId: prodId, verdict: "unhealthy", source: "api", reasons: ["checkout 5xx 4.1% vs 0.3% before"], at: at(45) });
    expect(r.reverted).toEqual([prodFlip]);
    expect((await served("production")).state.enabled).toBe(false);
    const flip = await flipOf(prodFlip);
    expect(flip.status).toBe("reverted");
    const halted = await m.prisma.governedChange.findFirstOrThrow({ where: { id: flip.changeId! } });
    expect(halted.status).toBe("halted");
    const auto = await m.prisma.governedChange.findFirstOrThrow({ where: { organizationId: org, environmentId: prodId, submittedByApiKeyId: m.store.FLAGS_AUTO_SUBMITTER } });
    expect(auto.status).toBe("applied");
    // Later ticks don't move a reverted rollout.
    await m.store.tickFlags(at(90));
    expect((await served("production")).state.enabled).toBe(false);
    const audit = await m.prisma.auditEvent.findMany({ where: { organizationId: org, kind: { startsWith: "flag." } }, select: { kind: true } });
    expect(audit.map((a) => a.kind)).toEqual(expect.arrayContaining(["flag.created", "flag.change_requested", "flag.step_applied", "flag.auto_reverted"]));
  });

  it("turning off is a return to the earlier off state, so a freeze doesn't stop it", async () => {
    await m.prisma.environment.update({ where: { id: prodId }, data: { approvalPolicyId: null } });
    const on = await m.store.requestFlip(owner, { flagKey: "new-checkout", environment: "production", enabled: true, steps: [10, 100], stepMinutes: 15, reason: "Second attempt after the fix" }, at(100));
    expect(on.ok && on.value.status).toBe("rolling_out");
    await m.prisma.environment.update({ where: { id: prodId }, data: { changeWindowRuleJson: { freezes: [{ startUtc: at(100).toISOString(), endUtc: at(200).toISOString(), reason: "Freeze" }] } } });
    const off = await m.store.requestFlip(owner, { flagKey: "new-checkout", environment: "production", enabled: false, reason: "Turn it off during the freeze" }, at(110));
    expect(off.ok && off.value.status).toBe("applied");
    expect((await served("production")).state.enabled).toBe(false);
    // Turning on is not a return, so the freeze refuses it.
    const blocked = await m.store.requestFlip(owner, { flagKey: "new-checkout", environment: "production", enabled: true, steps: [10, 100], reason: "Try again inside the freeze" }, at(120));
    expect(blocked.ok && blocked.value.status).toBe("blocked");
    expect(blocked.ok && blocked.value.blockedReason).toBe("deployment_freeze_active");
    await m.prisma.environment.update({ where: { id: prodId }, data: { changeWindowRuleJson: { freezes: [] } } });
  });

  it("starts a scheduled change when it is due", async () => {
    const r = await m.store.requestFlip(owner, { flagKey: "new-checkout", environment: "dev", enabled: false, reason: "Turn off in dev overnight", scheduledFor: at(300).toISOString() }, at(200));
    expect(r.ok && r.value.status).toBe("scheduled");
    await m.store.tickFlags(at(250));
    expect((await served("dev")).state.enabled).toBe(true);
    await m.store.tickFlags(at(301));
    expect((await served("dev")).state.enabled).toBe(false);
  });

  it("V19 Watch turns a flag back off when a service starts failing after the change, and names it", async () => {
    await m.store.createFlag(owner, { key: "new-search", name: "New search" });
    const service = await m.prisma.watchService.create({ data: { organizationId: org, name: "Search API", environmentId: devId, repositoryFullName: "acme/search", createdByUserId: owner.userId } });
    const sample = (min: number, ok: boolean) => ({ organizationId: org, serviceId: service.id, checkId: "health", at: at(min), ok, latencyMs: 90 });
    await m.prisma.watchSample.createMany({ data: [sample(340, true), sample(360, true), sample(380, true)] });
    const r = await m.store.requestFlip(owner, { flagKey: "new-search", environment: "dev", enabled: true, steps: [50, 100], stepMinutes: 15, reason: "Try the new search" }, at(400));
    expect(r.ok && r.value.status).toBe("rolling_out");
    if (!r.ok) return;
    expect((await flipOf(r.value.id)).startedAt?.toISOString()).toBe(at(400).toISOString());

    // Healthy since the change: nothing happens.
    await m.prisma.watchSample.createMany({ data: [sample(402, true), sample(404, true)] });
    expect(await m.bridge.watchFlagRollouts(at(405))).toEqual({ judged: 1, reverted: 0 });
    expect((await served("dev", "new-search")).state.enabled).toBe(true);

    // The health check fails its last two runs: V19 Watch reverts the flag on its own.
    await m.prisma.watchSample.createMany({ data: [sample(406, false), sample(408, false)] });
    expect(await m.bridge.watchFlagRollouts(at(409))).toEqual({ judged: 1, reverted: 1 });
    expect((await served("dev", "new-search")).state.enabled).toBe(false);
    const flip = await flipOf(r.value.id);
    expect(flip.status).toBe("reverted");
    expect(flip.revertedReason).toMatch(/^V19 Watch: Search API: /);
    // A reverted change isn't judged again.
    expect(await m.bridge.watchFlagRollouts(at(415))).toEqual({ judged: 0, reverted: 0 });
  });
});

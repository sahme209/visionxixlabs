/**
 * V19 On-call against a real PostgreSQL database: paging, escalation, the nobody-on-call fallback,
 * acknowledge (desktop and email link), closing with the incident, and the linked change.
 * Runs only when V19_ON_CALL_TEST_DATABASE_URL points at a disposable database with the current schema
 * (for example a local Postgres after `prisma db push`).
 */
import { createRequire } from "node:module";
import type { PrismaClient as Client } from "@/lib/prismaClient";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const ports = vi.hoisted(() => ({ db: null as Client | null }));
vi.mock("@/lib/db", () => ({ get prisma() { return ports.db; } }));
// Actions taken through the HTTP handlers send with the real sender; catch those emails here instead of Resend.
const outbox = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; text: string }> }));
vi.mock("resend", () => ({ Resend: class { emails = { send: async (m: { to: string; subject: string; text: string }) => { outbox.sent.push({ to: m.to, subject: m.subject, text: m.text }); return { error: null }; } }; } }));

const url = process.env.V19_ON_CALL_TEST_DATABASE_URL;
const { PrismaClient } = createRequire(import.meta.url)("../../generated/prisma/client.js") as typeof import("@/lib/prismaClient");

const org = `ws_oncall_${Date.now().toString(36)}`;
// Real time: readOnCall reads "who is on call now" from the clock, so the test timeline starts at this minute.
const T0 = new Date(Math.ceil((Date.now() + 1_000) / 60_000) * 60_000); // just after the policies are created
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const sent = outbox.sent;
const send = async (to: string, email: { subject: string; text: string }) => { sent.push({ to, subject: email.subject, text: email.text }); return true; };

describe.skipIf(!url)("V19 On-call on PostgreSQL", () => {
  let db: Client;
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url! }) });
    ports.db = db;
    process.env.ON_CALL_TOKEN_SECRET = "on-call-test-secret-0123456789";
    process.env.RESEND_API_KEY = "re_test_caught_by_the_mock_above";
    const users = [
      { id: `${org}_ana`, email: `ana@${org}.test`, name: "Ana", role: "operator" as const },
      { id: `${org}_ben`, email: `ben@${org}.test`, name: "Ben", role: "operator" as const },
      { id: `${org}_own`, email: `owner@${org}.test`, name: "Olu", role: "owner" as const },
    ];
    for (const u of users) {
      await db.user.create({ data: { id: u.id, email: u.email, name: u.name, emailVerifiedAt: T0 } });
      await db.orgMembership.create({ data: { userId: u.id, organizationId: org, role: u.role, acceptedAt: T0 } });
    }
    await db.environment.create({ data: { id: `${org}_prod`, organizationId: org, name: "Production", slug: "production", tier: "prod" } as never });
    await db.deploymentExecution.create({ data: {
      id: `${org}_run`, organizationId: org, environmentId: `${org}_prod`, repositoryFullName: "acme/api", sourceRef: "main", sourceCommitSha: "abc123def4567890",
      pullRequestUrl: "https://github.com/acme/api/pull/42", workflowUrl: "https://github.com/acme/api/actions/runs/9", source: "desktop", triggeredByUserId: `${org}_ben`, status: "completed", conclusion: "failure",
    } as never });
  });
  afterAll(async () => {
    if (!db) return;
    for (const table of ["onCallPageEvent", "onCallPage", "onCallEscalationPolicy", "onCallOverride", "onCallSchedule", "deploymentIncident", "deploymentExecution", "environment", "auditEvent", "orgMembership"] as const) {
      await (db[table] as unknown as { deleteMany(a: unknown): Promise<unknown> }).deleteMany({ where: { organizationId: org } }).catch(() => undefined);
    }
    await db.user.deleteMany({ where: { id: { startsWith: org } } });
    await db.$disconnect();
  });

  it("pages the person on call with the linked change, escalates, then stops on acknowledge", async () => {
    const { changeOnCall, readOnCall } = await import("../onCallHttp");
    const { tickOnCall, acknowledgePage } = await import("../onCallServer");
    const owner = { organizationId: org, userId: `${org}_own`, isAdmin: true };
    const sched = await changeOnCall(owner, { action: "save_schedule", name: "Platform", timeZone: "America/New_York", rotationStartAt: at(-60).toISOString(), shiftHours: 168, participantUserIds: [`${org}_ana`, `${org}_ben`] });
    expect(sched.status).toBe(200);
    const scheduleId = (sched.body.data as { id: string }).id;
    const refused = await changeOnCall({ ...owner, userId: `${org}_ana`, isAdmin: false }, { action: "save_policy", name: "x", severities: ["high"], steps: [], repeatTimes: 0 });
    expect(refused).toEqual({ status: 403, body: { ok: false, error: "workspace_admin_required" } });
    const policy = await changeOnCall(owner, { action: "save_policy", name: "Production incidents", severities: ["high", "critical"], repeatTimes: 0, steps: [
      { afterMinutes: 0, target: { kind: "schedule", id: scheduleId } },
      { afterMinutes: 10, target: { kind: "user", id: `${org}_ben` } },
    ] });
    expect(policy.status).toBe(200);

    // A low-severity incident is not covered; a high one is.
    await db.deploymentIncident.create({ data: { id: `${org}_low`, organizationId: org, releaseId: `${org}_run`, severity: "low", title: "Staging blip", reportedByUserId: `${org}_ben`, reportedAt: at(0) } });
    await db.deploymentIncident.create({ data: { id: `${org}_inc`, organizationId: org, releaseId: `${org}_run`, severity: "high", title: "Deployment to Production failed", reportedByUserId: `${org}_ben`, reportedAt: at(0) } });
    const first = await tickOnCall(at(1), send);
    expect(first.opened).toBe(1);
    expect(sent.map((s) => s.to)).toEqual([`ana@${org}.test`]);
    expect(sent[0].subject).toBe("[V19 On-call] HIGH: Deployment to Production failed");
    expect(sent[0].text).toContain("Linked change: Deploy of acme/api@main (abc123def456) to Production by Ben");
    expect(sent[0].text).toContain("Pull request: https://github.com/acme/api/pull/42");
    expect(sent[0].text).toMatch(/Acknowledge \(stops escalation\): https?:\/\/[^\s]+\/on-call\/ack\?t=/);

    // A second pass in the same minute pages nobody again.
    expect(await tickOnCall(at(1), send)).toMatchObject({ opened: 0, escalated: 0 });
    expect(sent).toHaveLength(1);

    // Ana's desktop sees it as hers.
    const anaRead = await readOnCall({ organizationId: org, userId: `${org}_ana`, isAdmin: false });
    const anaData = anaRead.body.data as { myPages: Array<{ id: string; canAcknowledge: boolean; cause: { label: string } }>; schedules: Array<{ now: { userId: string } }> };
    expect(anaData.myPages).toHaveLength(1);
    expect(anaData.myPages[0].canAcknowledge).toBe(true);
    expect(anaData.schedules[0].now.userId).toBe(`${org}_ana`);
    // The page says who it moves to next and when.
    expect((anaRead.body.data as { myPages: Array<{ nextStep: unknown }> }).myPages[0].nextStep).toEqual({ at: at(11).toISOString(), userId: `${org}_ben`, userIds: [`${org}_ben`], scheduleName: null });

    // Nobody acknowledges: after 10 minutes Ben is paged and told it moved to him.
    const second = await tickOnCall(at(11), send);
    expect(second.escalated).toBe(1);
    expect(sent.map((s) => s.to)).toEqual([`ana@${org}.test`, `ben@${org}.test`]);
    expect(sent[1].text).toContain("Nobody acknowledged this page yet, so it moved to you.");

    // Someone who was never paged can't acknowledge; Ana (paged at step 1) can, from her email link.
    const page = await db.onCallPage.findFirstOrThrow({ where: { incidentId: `${org}_inc` } });
    expect(await acknowledgePage({ organizationId: org, pageId: page.id, userId: `${org}_stranger`, isAdmin: false, via: "desktop" })).toEqual({ ok: false, error: "page_not_yours" });
    const { acknowledgeFromLink, readPageForLink } = await import("../onCallServer");
    const token = decodeURIComponent(sent[0].text.match(/ack\?t=([^\s]+)/)![1]);
    expect(await readPageForLink(token)).toMatchObject({ ok: true, title: "Deployment to Production failed", status: "triggered" });
    expect(await acknowledgeFromLink(token)).toBe("acknowledged");
    expect(await acknowledgeFromLink(token)).toBe("already_handled");
    expect(await acknowledgeFromLink(`${token}x`)).toBe("invalid");
    expect(await tickOnCall(at(40), send)).toMatchObject({ escalated: 0 });
    expect(sent).toHaveLength(2);

    // Resolving the incident in Tickets closes the page.
    await db.deploymentIncident.update({ where: { id: `${org}_inc` }, data: { status: "resolved", resolvedAt: at(45) } });
    expect(await tickOnCall(at(46), send)).toMatchObject({ resolved: 1 });
    const events = await db.onCallPageEvent.findMany({ where: { pageId: page.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.kind)).toEqual(["triggered", "notified", "escalated", "notified", "acknowledged", "resolved"]);
    const audit = await db.auditEvent.findMany({ where: { organizationId: org }, select: { kind: true } });
    expect(audit.map((a) => a.kind)).toEqual(expect.arrayContaining(["on_call.schedule_created", "on_call.policy_created", "on_call.page_triggered", "on_call.page_escalated", "on_call.page_acknowledged"]));
  });

  it("pages owners and admins when nobody is on call, and refuses deleting a schedule a policy uses", async () => {
    const { changeOnCall } = await import("../onCallHttp");
    const { tickOnCall } = await import("../onCallServer");
    const owner = { organizationId: org, userId: `${org}_own`, isAdmin: true };
    const schedule = await db.onCallSchedule.findFirstOrThrow({ where: { organizationId: org } });
    expect(await changeOnCall(owner, { action: "delete_schedule", id: schedule.id })).toEqual({ status: 409, body: { ok: false, error: "schedule_in_use" } });
    // Push the rotation's start into the future: nobody is on call yet.
    await changeOnCall(owner, { action: "save_schedule", id: schedule.id, name: "Platform", timeZone: "UTC", rotationStartAt: at(10_000).toISOString(), shiftHours: 168, participantUserIds: schedule.participantUserIds });
    sent.length = 0;
    await db.deploymentIncident.create({ data: { id: `${org}_inc2`, organizationId: org, releaseId: `${org}_run`, severity: "critical", title: "Rollback failed", reportedByUserId: `${org}_ben`, reportedAt: at(100) } });
    expect(await tickOnCall(at(101), send)).toMatchObject({ opened: 1 });
    expect(sent.map((s) => s.to)).toEqual([`owner@${org}.test`]);
    const page = await db.onCallPage.findFirstOrThrow({ where: { incidentId: `${org}_inc2` } });
    expect(page.currentUserIds).toEqual([`${org}_own`]);
    const kinds = (await db.onCallPageEvent.findMany({ where: { pageId: page.id } })).map((e) => e.kind);
    expect(kinds).toContain("nobody_on_call");
  });
  it("lets someone in the rotation cover a shift, tells the person replaced, and hands it back", async () => {
    const { changeOnCall, readOnCall } = await import("../onCallHttp");
    const { sendCoverNotice } = await import("../onCallServer");
    const owner = { organizationId: org, userId: `${org}_own`, isAdmin: true };
    const ben = { organizationId: org, userId: `${org}_ben`, isAdmin: false };
    const schedule = await db.onCallSchedule.findFirstOrThrow({ where: { organizationId: org } });
    // Put Ana back on call now.
    await changeOnCall(owner, { action: "save_schedule", id: schedule.id, name: "Platform", timeZone: "UTC", rotationStartAt: new Date(Date.now() - 3_600_000).toISOString(), shiftHours: 168, participantUserIds: schedule.participantUserIds });

    // Someone outside the rotation can't.
    await db.user.create({ data: { id: `${org}_cat`, email: `cat@${org}.test`, name: "Cat", emailVerifiedAt: T0 } });
    await db.orgMembership.create({ data: { userId: `${org}_cat`, organizationId: org, role: "operator", acceptedAt: T0 } });
    const endsAt = new Date(Date.now() + 4 * 3_600_000).toISOString();
    expect(await changeOnCall({ organizationId: org, userId: `${org}_cat`, isAdmin: false }, { action: "cover", scheduleId: schedule.id, endsAt })).toEqual({ status: 403, body: { ok: false, error: "cover_not_participant" } });

    // Ben covers the next 4 hours: he is on call now, Ana is the one replaced.
    const covered = await changeOnCall(ben, { action: "cover", scheduleId: schedule.id, endsAt });
    expect(covered.status).toBe(200);
    expect(covered.body.data).toMatchObject({ replacedUserId: `${org}_ana`, emailed: true });
    expect(sent[sent.length - 1]).toMatchObject({ to: `ana@${org}.test`, subject: "[V19 On-call] Ben is covering your shift on Platform" });
    const benRead = (await readOnCall(ben)).body.data as { schedules: Array<{ now: { userId: string; source: string }; rotation: { userId: string }; overrides: Array<{ id: string; userId: string; canRelease: boolean }> }> };
    expect(benRead.schedules[0].now).toMatchObject({ userId: `${org}_ben`, source: "override" });
    expect(benRead.schedules[0].rotation.userId).toBe(`${org}_ana`);
    const override = benRead.schedules[0].overrides.find((o) => o.userId === `${org}_ben`)!;
    expect(override.canRelease).toBe(true);

    // The email Ana gets (sent through the same helper the cover uses).
    const mail: Array<{ to: string; subject: string }> = [];
    expect(await sendCoverNotice({ toUserId: `${org}_ana`, coverName: "Ben", scheduleName: "Platform", from: "now", until: "later" }, async (to, e) => { mail.push({ to, subject: e.subject }); return true; })).toBe(true);
    expect(mail).toEqual([{ to: `ana@${org}.test`, subject: "[V19 On-call] Ben is covering your shift on Platform" }]);

    // Ana can't hand back Ben's cover; Ben can.
    expect(await changeOnCall({ organizationId: org, userId: `${org}_ana`, isAdmin: false }, { action: "release_cover", id: override.id })).toEqual({ status: 403, body: { ok: false, error: "override_not_yours" } });
    expect((await changeOnCall(ben, { action: "release_cover", id: override.id })).status).toBe(200);
    const after = (await readOnCall(ben)).body.data as { schedules: Array<{ now: { userId: string } }> };
    expect(after.schedules[0].now.userId).toBe(`${org}_ana`);
    const audit = await db.auditEvent.findMany({ where: { organizationId: org }, select: { kind: true } });
    expect(audit.map((a) => a.kind)).toEqual(expect.arrayContaining(["on_call.shift_covered", "on_call.cover_released"]));
  });
  it("pages several targets in one step, escalates now and hands a page to someone by name", async () => {
    const { changeOnCall, readOnCall } = await import("../onCallHttp");
    const { tickOnCall } = await import("../onCallServer");
    const owner = { organizationId: org, userId: `${org}_own`, isAdmin: true };
    const ana = { organizationId: org, userId: `${org}_ana`, isAdmin: false };
    const ben = { organizationId: org, userId: `${org}_ben`, isAdmin: false };
    const cat = { organizationId: org, userId: `${org}_cat`, isAdmin: false };
    // Close what the earlier tests left open, so only the new incident pages.
    await db.deploymentIncident.updateMany({ where: { organizationId: org, status: "open" }, data: { status: "resolved", resolvedAt: new Date() } });
    await tickOnCall(new Date(), send);
    const schedule = await db.onCallSchedule.findFirstOrThrow({ where: { organizationId: org } });
    const policy = await db.onCallEscalationPolicy.findFirstOrThrow({ where: { organizationId: org } });
    const saved = await changeOnCall(owner, { action: "save_policy", id: policy.id, name: "Production incidents", severities: ["high", "critical"], repeatTimes: 0, steps: [
      { afterMinutes: 0, target: { kind: "schedule", id: schedule.id }, also: [{ kind: "user", id: `${org}_cat` }] },
      { afterMinutes: 10, target: { kind: "user", id: `${org}_ben` } },
      { afterMinutes: 20, target: { kind: "user", id: `${org}_own` } },
    ] });
    expect(saved.status).toBe(200);
    // A schedule named only as an extra target still can't be deleted from under the policy.
    await changeOnCall(owner, { action: "save_policy", id: policy.id, name: "Production incidents", severities: ["high", "critical"], repeatTimes: 0, steps: [
      { afterMinutes: 0, target: { kind: "user", id: `${org}_cat` }, also: [{ kind: "schedule", id: schedule.id }] },
      { afterMinutes: 10, target: { kind: "user", id: `${org}_ben` } },
      { afterMinutes: 20, target: { kind: "user", id: `${org}_own` } },
    ] });
    expect(await changeOnCall(owner, { action: "delete_schedule", id: schedule.id })).toEqual({ status: 409, body: { ok: false, error: "schedule_in_use" } });

    sent.length = 0;
    const now = new Date();
    await db.deploymentIncident.create({ data: { id: `${org}_inc3`, organizationId: org, releaseId: `${org}_run`, severity: "high", title: "Checkout is down", reportedByUserId: `${org}_ben`, reportedAt: now } });
    expect(await tickOnCall(now, send)).toMatchObject({ opened: 1 });
    // Step 1 pages Cat and whoever is on call in Platform (Ana) at the same moment.
    expect(sent.map((s) => s.to).sort()).toEqual([`ana@${org}.test`, `cat@${org}.test`]);
    const page = await db.onCallPage.findFirstOrThrow({ where: { incidentId: `${org}_inc3` } });
    expect([...page.currentUserIds].sort()).toEqual([`${org}_ana`, `${org}_cat`]);

    // Ben wasn't paged, so he can't send it on. Ana can: step 2 pages Ben now, step 3 keeps its time.
    expect(await changeOnCall(ben, { action: "escalate_now", pageId: page.id })).toEqual({ status: 403, body: { ok: false, error: "page_not_yours" } });
    const anaSees = ((await readOnCall(ana)).body.data as { myPages: Array<{ id: string; canEscalate: boolean; canReassign: boolean; nextStep: { userId: string } }> }).myPages.find((p) => p.id === page.id)!;
    expect(anaSees).toMatchObject({ canEscalate: true, canReassign: true, nextStep: { userId: `${org}_ben` } });
    const escalated = await changeOnCall(ana, { action: "escalate_now", pageId: page.id });
    expect(escalated).toMatchObject({ status: 200, body: { ok: true, data: { userIds: [`${org}_ben`] } } });
    expect(sent[2]).toMatchObject({ to: `ben@${org}.test` });
    expect(sent[2].text).toContain("Nobody acknowledged this page yet, so it moved to you.");
    const afterEscalate = await db.onCallPage.findUniqueOrThrow({ where: { id: page.id } });
    expect(afterEscalate.stepIndex).toBe(1);
    expect(afterEscalate.nextEscalationAt?.getTime()).toBe(now.getTime() + 20 * 60_000);
    // A timed pass right after doesn't page step 2 a second time.
    expect(await tickOnCall(new Date(now.getTime() + 60_000), send)).toMatchObject({ escalated: 0 });
    expect(sent).toHaveLength(3);

    // Ben hands it to Cat by name: Cat is paged with who handed it over; handing it to her again is refused.
    expect(await changeOnCall(ben, { action: "reassign", pageId: page.id, toUserId: `${org}_stranger` })).toEqual({ status: 400, body: { ok: false, error: "participant_not_member" } });
    expect((await changeOnCall(ben, { action: "reassign", pageId: page.id, toUserId: `${org}_cat` })).status).toBe(200);
    expect(sent[3]).toMatchObject({ to: `cat@${org}.test` });
    expect(sent[3].text).toContain("Ben handed this page to you.");
    expect((await db.onCallPage.findUniqueOrThrow({ where: { id: page.id } })).currentUserIds).toEqual([`${org}_cat`]);
    expect(await changeOnCall(ben, { action: "reassign", pageId: page.id, toUserId: `${org}_cat` })).toEqual({ status: 409, body: { ok: false, error: "reassign_same_person" } });

    // On to the last step, then there is nothing left to escalate to.
    expect((await changeOnCall(cat, { action: "escalate_now", pageId: page.id })).status).toBe(200);
    expect(sent[4]).toMatchObject({ to: `owner@${org}.test` });
    expect(await changeOnCall(cat, { action: "escalate_now", pageId: page.id })).toEqual({ status: 409, body: { ok: false, error: "no_next_step" } });
    const catSees = ((await readOnCall(cat)).body.data as { pages: Array<{ id: string; canEscalate: boolean }> }).pages.find((p) => p.id === page.id)!;
    expect(catSees.canEscalate).toBe(false);

    // Acknowledge ends it: nothing can be sent on or handed over afterwards.
    expect((await changeOnCall(cat, { action: "acknowledge", pageId: page.id })).status).toBe(200);
    expect(await changeOnCall(cat, { action: "reassign", pageId: page.id, toUserId: `${org}_ben` })).toEqual({ status: 409, body: { ok: false, error: "page_already_handled" } });
    const kinds = (await db.onCallPageEvent.findMany({ where: { pageId: page.id }, orderBy: { createdAt: "asc" } })).map((e) => e.kind);
    expect(kinds).toEqual(["triggered", "notified", "escalated", "notified", "reassigned", "notified", "escalated", "notified", "acknowledged"]);
    const audit = await db.auditEvent.findMany({ where: { organizationId: org }, select: { kind: true } });
    expect(audit.map((a) => a.kind)).toEqual(expect.arrayContaining(["on_call.page_reassigned"]));
  });
});

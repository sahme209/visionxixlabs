import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/supportAgent/tools.server", () => ({ sendSupportEmail: vi.fn() }));
vi.mock("../engineOverview.server", () => ({ readEngineOverview: vi.fn() }));
import { alertEngineJobs, type EngineAlertDeps } from "../engineAlerts.server";
import { composeEngineAlert, engineAlertJobs, engineJobView, type EngineJobView, type EngineRun } from "../engineStatus";
import { RECOVERY_MAX_PER_PASS, planEngineRecovery } from "../engineRecovery";

const now = new Date("2026-12-07T10:07:00Z");
const minAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const run = (m: number, outcome: EngineRun["outcome"], note: string | null = null): EngineRun => ({
  startedAt: minAgo(m), finishedAt: new Date(minAgo(m).getTime() + 2_000), outcome, durationMs: 2_000, note,
});
const failingTwice = engineJobView({ path: "/api/cron/webhook-queue", schedule: "*/5 * * * *" }, [run(2, "failed", "db_down"), run(7, "failed")], now);
const failingOnce = engineJobView({ path: "/api/cron/ops-watchdog", schedule: "*/5 * * * *" }, [run(2, "failed"), run(7, "ok")], now);
const late = engineJobView({ path: "/api/cron/expire-approvals", schedule: "0 * * * *" }, [run(180, "ok")], now);
const healthy = engineJobView({ path: "/api/cron/b", schedule: "*/5 * * * *" }, [run(2, "ok")], now);
const unsafeTwice = engineJobView({ path: "/api/cron/customer-notices", schedule: "*/5 * * * *" }, [run(2, "failed"), run(7, "failed")], now);

function deps(over: Partial<EngineAlertDeps> = {}, jobs: EngineJobView[] = [healthy, failingOnce, late, failingTwice]) {
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const recorded: string[] = [];
  const events: string[] = [];
  const d: EngineAlertDeps = {
    readOverview: async () => ({ generatedAt: now.toISOString(), verdict: { tone: "failure", text: "" }, jobs, recorded: true }),
    lastAlertAt: async () => null,
    record: async (job) => { recorded.push(job); },
    recipient: () => "founder@example.test",
    send: async (to, subject, text) => { sent.push({ to, subject, text }); },
    recoveryAttempts: async () => new Map(),
    recordAttempt: async (job, attempt) => { events.push(`attempt ${job} #${attempt}`); },
    recordResult: async (job, attempt, outcome) => { events.push(`result ${job} #${attempt} ${outcome}`); },
    rerun: async (path) => { events.push(`rerun ${path}`); return "ok"; },
    ...over,
  };
  return { d, sent, recorded, events };
}

describe("engine recovery", () => {
  it("re-runs safe stuck jobs itself, recording each try before it starts, and emails no one", async () => {
    const { d, sent, events } = deps();
    expect(await alertEngineJobs(now, d)).toEqual({
      retried: [{ job: "/api/cron/expire-approvals", outcome: "ok" }, { job: "/api/cron/webhook-queue", outcome: "ok" }],
      waiting: 0, alerted: 0, needYou: 0,
    });
    expect(events.indexOf("attempt /api/cron/webhook-queue #1")).toBeLessThan(events.indexOf("rerun /api/cron/webhook-queue"));
    expect(events).toContain("result /api/cron/webhook-queue #1 ok");
    expect(sent).toEqual([]);
  });

  it("doesn't re-run a job whose try can't be recorded", async () => {
    const { d, events } = deps({ recordAttempt: async () => { throw new Error("db down"); } }, [failingTwice]);
    const r = await alertEngineJobs(now, d);
    expect(r).toMatchObject({ retried: [{ job: "/api/cron/webhook-queue", outcome: "not_started" }] });
    expect(events.filter((e) => e.startsWith("rerun"))).toEqual([]);
  });

  it("backs off: 1 h after the first try, 2 h after the second", () => {
    const at = (tries: Date[]) => planEngineRecovery([failingTwice], new Map([[failingTwice.path, tries]]), now)[0];
    expect(at([minAgo(30)])).toMatchObject({ action: "wait", tries: 1, nextAt: new Date(minAgo(30).getTime() + 3_600_000).toISOString() });
    expect(at([minAgo(61)]).action).toBe("retry");
    expect(at([minAgo(90), minAgo(200)]).action).toBe("wait");
    expect(at([minAgo(121), minAgo(200)]).action).toBe("retry");
  });

  it("counts only tries since the job last worked", () => {
    const recovered = engineJobView({ path: "/api/cron/webhook-queue", schedule: "*/5 * * * *" }, [run(2, "failed"), run(20, "ok")], now);
    const old = [minAgo(300), minAgo(200), minAgo(100)];
    expect(planEngineRecovery([recovered], new Map([[recovered.path, old]]), now)[0]).toMatchObject({ action: "retry", tries: 0 });
  });

  it(`starts at most ${RECOVERY_MAX_PER_PASS} re-runs a pass; the rest wait for the next`, () => {
    const many = ["/api/cron/webhook-queue", "/api/cron/expire-approvals", "/api/cron/seal-audit", "/api/cron/status-sample", "/api/cron/live-truth"]
      .map((path) => engineJobView({ path, schedule: "*/5 * * * *" }, [run(2, "failed")], now));
    expect(planEngineRecovery(many, new Map(), now).map((d) => d.action)).toEqual(["retry", "retry", "retry", "retry", "wait"]);
  });

  it("emails once re-running is used up, saying what was tried", async () => {
    const tries = new Map([[failingTwice.path, [minAgo(10), minAgo(130), minAgo(200)]]]);
    const { d, sent, recorded } = deps({ recoveryAttempts: async () => tries }, [failingTwice]);
    expect(await alertEngineJobs(now, d)).toEqual({ retried: [], waiting: 0, alerted: 1, needYou: 1 });
    expect(sent[0].subject).toBe("[V19 engine] Webhook queue needs you");
    expect(sent[0].text).toContain("Webhook queue (/api/cron/webhook-queue): The last 2 runs failed (db_down).");
    expect(sent[0].text).toContain("V19 re-ran it 3 times by itself; it still doesn't work.");
    expect(sent[0].text).toContain("Next: Open the job's logs.");
    expect(recorded).toEqual(["/api/cron/webhook-queue"]);
  });

  it("emails at once about a job that isn't safe to repeat, and never re-runs it", async () => {
    const { d, sent, events } = deps({}, [unsafeTwice]);
    expect(await alertEngineJobs(now, d)).toMatchObject({ retried: [], alerted: 1 });
    expect(sent[0].text).toContain("a second run could repeat what it does");
    expect(events).toEqual([]);
  });

  it("without a cron secret or app address, hands safe jobs to a person and says why", async () => {
    const { d, sent } = deps({ rerun: null });
    expect(await alertEngineJobs(now, d)).toEqual({ retried: [], waiting: 0, alerted: 2, needYou: 2 });
    expect(sent[0].subject).toBe("[V19 engine] 2 scheduled jobs need you");
    expect(sent[0].text).toContain("couldn't re-run it by itself");
  });
});

describe("engine alerts", () => {
  it("picks repeat failures and late jobs, not a single blip", () => {
    expect(engineAlertJobs([healthy, failingOnce, late, failingTwice]).map((j) => j.path)).toEqual(["/api/cron/webhook-queue", "/api/cron/expire-approvals"]);
  });

  it("waits a day before emailing about the same job again", async () => {
    const { d, sent } = deps({ rerun: null, lastAlertAt: async (job) => (job === "/api/cron/webhook-queue" ? new Date(now.getTime() - 3_600_000) : null) });
    expect(await alertEngineJobs(now, d)).toMatchObject({ alerted: 1, needYou: 2 });
    expect(sent[0].subject).toBe("[V19 engine] Expire approvals needs you");
  });

  it("stays quiet when run records can't be read, and records nothing when the email fails", async () => {
    expect(await alertEngineJobs(now, deps({ readOverview: async () => ({ generatedAt: "", verdict: { tone: "good", text: "" }, jobs: [], recorded: false }) }).d)).toBe("unavailable");
    const { d, recorded } = deps({ rerun: null, send: async () => { throw new Error("mail down"); } });
    await expect(alertEngineJobs(now, d)).rejects.toThrow("mail down");
    expect(recorded).toEqual([]);
  });

  it("subject names a single job", () => {
    expect(composeEngineAlert([late], "https://x.test/founder/engine").subject).toBe("[V19 engine] Expire approvals needs you");
  });
});

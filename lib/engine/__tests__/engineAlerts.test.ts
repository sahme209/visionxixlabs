import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/supportAgent/tools.server", () => ({ sendSupportEmail: vi.fn() }));
vi.mock("../engineOverview.server", () => ({ readEngineOverview: vi.fn() }));
import { alertEngineJobs, type EngineAlertDeps } from "../engineAlerts.server";
import { composeEngineAlert, engineAlertJobs, engineJobView, type EngineRun } from "../engineStatus";

const now = new Date("2026-12-07T10:07:00Z");
const run = (minAgo: number, outcome: EngineRun["outcome"], note: string | null = null): EngineRun => ({
  startedAt: new Date(now.getTime() - minAgo * 60_000), finishedAt: new Date(now.getTime() - minAgo * 60_000 + 2_000), outcome, durationMs: 2_000, note,
});
const failingTwice = engineJobView({ path: "/api/cron/webhook-queue", schedule: "*/5 * * * *" }, [run(2, "failed", "db_down"), run(7, "failed")], now);
const failingOnce = engineJobView({ path: "/api/cron/ops-watchdog", schedule: "*/5 * * * *" }, [run(2, "failed"), run(7, "ok")], now);
const late = engineJobView({ path: "/api/cron/expire-approvals", schedule: "0 * * * *" }, [run(180, "ok")], now);
const healthy = engineJobView({ path: "/api/cron/b", schedule: "*/5 * * * *" }, [run(2, "ok")], now);

function deps(over: Partial<EngineAlertDeps> = {}) {
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const recorded: string[] = [];
  const d: EngineAlertDeps = {
    readOverview: async () => ({ generatedAt: now.toISOString(), verdict: { tone: "failure", text: "" }, jobs: [healthy, failingOnce, late, failingTwice], recorded: true }),
    lastAlertAt: async () => null,
    record: async (job) => { recorded.push(job); },
    recipient: () => "founder@example.test",
    send: async (to, subject, text) => { sent.push({ to, subject, text }); },
    ...over,
  };
  return { d, sent, recorded };
}

describe("engine alerts", () => {
  it("picks repeat failures and late jobs, not a single blip", () => {
    expect(engineAlertJobs([healthy, failingOnce, late, failingTwice]).map((j) => j.path)).toEqual(["/api/cron/webhook-queue", "/api/cron/expire-approvals"]);
  });

  it("sends one email naming each job with its next step, and records each", async () => {
    const { d, sent, recorded } = deps();
    expect(await alertEngineJobs(now, d)).toEqual({ alerted: 2, needYou: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("[V19 engine] 2 scheduled jobs need you");
    expect(sent[0].text).toContain("Webhook queue (/api/cron/webhook-queue): The last 2 runs failed (db_down).");
    expect(sent[0].text).toContain("Next: Open the job's logs.");
    expect(sent[0].text).toContain("Nothing was changed.");
    expect(recorded).toEqual(["/api/cron/webhook-queue", "/api/cron/expire-approvals"]);
  });

  it("waits a day before emailing about the same job again", async () => {
    const { d, sent } = deps({ lastAlertAt: async (job) => (job === "/api/cron/webhook-queue" ? new Date(now.getTime() - 3_600_000) : null) });
    expect(await alertEngineJobs(now, d)).toEqual({ alerted: 1, needYou: 2 });
    expect(sent[0].subject).toBe("[V19 engine] Expire approvals needs you");
  });

  it("stays quiet when run records can't be read, and records nothing when the email fails", async () => {
    expect(await alertEngineJobs(now, deps({ readOverview: async () => ({ generatedAt: "", verdict: { tone: "good", text: "" }, jobs: [], recorded: false }) }).d)).toBe("unavailable");
    const { d, recorded } = deps({ send: async () => { throw new Error("mail down"); } });
    await expect(alertEngineJobs(now, d)).rejects.toThrow("mail down");
    expect(recorded).toEqual([]);
  });

  it("subject names a single job", () => {
    expect(composeEngineAlert([late], "https://x.test/founder/engine").subject).toBe("[V19 engine] Expire approvals needs you");
  });
});

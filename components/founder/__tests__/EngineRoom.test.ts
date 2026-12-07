// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { EngineRoom } from "../EngineRoom";
import { engineJobView, engineVerdict, sortEngineJobs, type EngineRun } from "@/lib/engine/engineStatus";
afterEach(cleanup);

const now = new Date("2026-12-07T10:07:00Z");
const run = (minAgo: number, outcome: EngineRun["outcome"]): EngineRun => ({ startedAt: new Date(now.getTime() - minAgo * 60_000), finishedAt: null, outcome, durationMs: 1200, note: null });
const overview = (jobs: ReturnType<typeof engineJobView>[]) => ({ generatedAt: now.toISOString(), verdict: engineVerdict(jobs), jobs: sortEngineJobs(jobs), recorded: true });

describe("EngineRoom", () => {
  it("puts jobs that need attention first, with what to do, and groups the rest by cadence", () => {
    render(createElement(EngineRoom, { overview: overview([
      engineJobView({ path: "/api/cron/webhook-queue", schedule: "* * * * *" }, [run(0, "ok")], now),
      engineJobView({ path: "/api/cron/certificate-check", schedule: "*/5 * * * *" }, [run(2, "failed")], now),
      engineJobView({ path: "/api/cron/seal-audit", schedule: "5 * * * *" }, [], now),
    ]) }));
    expect(screen.getByText("1 job of 3 needs you.")).toBeTruthy();
    const needs = screen.getByRole("heading", { name: "Needs you" }).parentElement as HTMLElement;
    expect(needs.textContent).toContain("Certificate check");
    expect(needs.textContent).toContain("The last run failed.");
    expect(screen.getByText("Every minute")).toBeTruthy();
    expect(screen.getByText("Webhook queue")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide healthy jobs" }));
    expect(screen.queryByText("Webhook queue")).toBeNull();
  });

  it("says when every job is fine and when run history can't be read", () => {
    render(createElement(EngineRoom, { overview: { ...overview([engineJobView({ path: "/api/cron/webhook-queue", schedule: "* * * * *" }, [run(0, "ok")], now)]), recorded: false } }));
    expect(screen.getByText("The job is running on time.")).toBeTruthy();
    expect(screen.getByText(/Run history can.t be read yet/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Needs you" })).toBeNull();
  });
});

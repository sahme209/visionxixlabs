// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { WatchPanel } from "../WatchPanel";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const now = new Date();
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
const signal = (verdict: string, reasons: string[] = []) => ({ verdict, reasons, release: { executionId: `dep_${verdict}`, commitSha: "b".repeat(40), liveSince: minutesAgo(12) }, probes: { runs: 3, failed: verdict === "failing" ? 3 : 0, p95Ms: 120 }, traffic: null });
const check = (id: string, ok: boolean) => ({ id, name: `${id} check`, url: "https://acme.com/health", method: "GET", expectStatusMin: 200, expectStatusMax: 399, mustContain: null, timeoutMs: 5000, intervalMinutes: 5, enabled: true, lastRunAt: minutesAgo(2), lastOk: ok, downSince: null, uptime30d: null, recent: [{ at: minutesAgo(7), ok: true, latencyMs: 90, failure: null, statusCode: 200 }, { at: minutesAgo(2), ok, latencyMs: ok ? 120 : null, failure: ok ? null : "unexpected_status", statusCode: ok ? 200 : 503 }] });
const service = (id: string, name: string, verdict: string, extra: Record<string, unknown> = {}) => ({
  id, name, environmentId: "env", environmentName: "Production", repositoryFullName: `acme/${id}`, hostingAppId: null, rollbackMode: "notify", windowMinutes: 30, rollbackBy: null,
  signal: { ...signal(verdict, verdict === "failing" ? ["Health failed its last two runs."] : []), release: { executionId: `dep_${id}`, commitSha: "b".repeat(40), liveSince: minutesAgo(12) } },
  previous: { commitSha: "a".repeat(40), liveSince: minutesAgo(120) }, currentOutcome: verdict === "failing" ? "notified" : null,
  checks: [check(`${id}-c`, verdict !== "failing")],
  releases: [{ executionId: `dep_${id}`, commitSha: "b".repeat(40), liveSince: minutesAgo(12), runs: 3, failed: verdict === "failing" ? 3 : 0, p95Ms: 120 }, { executionId: `old_${id}`, commitSha: "a".repeat(40), liveSince: minutesAgo(120), runs: 20, failed: 0, p95Ms: 100 }],
  ...extra,
});
const overview = (services: unknown[], extra: Record<string, unknown> = {}) => ({ ok: true, data: { canManage: true, services, statusPages: [], triggers: [], environments: [{ id: "env", name: "Production", slug: "production" }], hostingApps: [], alerts: { email: true, slack: null, webhook: null, afterFailures: 2 }, outages: [], readAt: now.toISOString(), ...extra } });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Watch board", () => {
  it("puts the failing service first with its rollback in place, and counts verdicts", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(overview([service("pay", "Payments API", "healthy"), service("portal", "Customer portal", "failing")]))));
    render(createElement(WatchPanel, { prefillAppId: null }));
    const cards = await screen.findAllByRole("heading", { level: 3 });
    expect(cards.map((h) => h.textContent)).toEqual(["Customer portal", "Payments API"]);
    expect(screen.getByText("1 failing")).toBeTruthy();
    expect(screen.getByText("1 healthy")).toBeTruthy();
    expect(screen.getByText(/Live · read/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Roll back to aaaaaaa" })).toHaveLength(1);
    // Release tiles: the live one is marked and judged by the live verdict.
    const ribbons = screen.getAllByRole("list", { name: "Releases, newest first" });
    expect(within(ribbons[0]!).getByText("Live")).toBeTruthy();
    expect(within(ribbons[0]!).getByText(/3\/3 failed · p95 120 ms/)).toBeTruthy();
  });

  it("asks once more before rolling back and shows the governed outcome", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json(overview([service("portal", "Customer portal", "failing")])))
      .mockResolvedValueOnce(json({ ok: true, outcome: "rollback_waiting_approval", detail: "deploy_approval_required", rollbackExecutionId: "dep_rb" }))
      .mockResolvedValue(json(overview([service("portal", "Customer portal", "failing", { currentOutcome: "rollback_waiting_approval" })])));
    vi.stubGlobal("fetch", f);
    render(createElement(WatchPanel, { prefillAppId: null }));
    fireEvent.click(await screen.findByRole("button", { name: "Roll back to aaaaaaa" }));
    expect(f).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Yes, roll back" }));
    await waitFor(() => expect(screen.getByText("Customer portal: Rollback needs an approval first.")).toBeTruthy());
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ action: "roll_back", serviceId: "portal" });
    await waitFor(() => expect(screen.getByText(/Rollback waits for an approval/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Roll back to aaaaaaa" })).toBeNull();
  });

  it("runs a check now and answers on the same line", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(json(overview([service("pay", "Payments API", "healthy")])))
      .mockResolvedValueOnce(json({ ok: true, result: { ok: true, latencyMs: 182, failure: null, statusCode: 200, at: now.toISOString() } }))
      .mockResolvedValueOnce(json(overview([service("pay", "Payments API", "healthy")])))
      .mockResolvedValueOnce(json({ ok: false, error: "ran_recently" }, 429))
      .mockResolvedValue(json(overview([service("pay", "Payments API", "healthy")])));
    vi.stubGlobal("fetch", f);
    render(createElement(WatchPanel, { prefillAppId: null }));
    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    await waitFor(() => expect(screen.getByText("Passed in 182 ms (HTTP 200)")).toBeTruthy());
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({ action: "run_check", id: "pay-c" });
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(screen.getByText(/ran less than 30 seconds ago/)).toBeTruthy());
    expect(screen.getByRole("img", { name: "Last 2 runs: 0 failed" })).toBeTruthy();
  });

  it("offers the first check on a new service and nothing for read-only members", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(overview([service("new", "New API", "unknown", { checks: [], releases: [], previous: null, currentOutcome: null })]))));
    render(createElement(WatchPanel, { prefillAppId: null }));
    expect(await screen.findByText("Add the first check.")).toBeTruthy();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => json({ ...overview([service("portal", "Customer portal", "failing")]), data: { ...overview([service("portal", "Customer portal", "failing")]).data, canManage: false } })));
    render(createElement(WatchPanel, { prefillAppId: null }));
    await screen.findByText("Customer portal");
    expect(screen.queryByRole("button", { name: /Roll back/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull();
  });

  it("shows a check that is down, its uptime, the outage with who was told, and saves alerts without ever showing an address", async () => {
    const down = service("portal", "Customer portal", "failing");
    down.checks[0] = { ...down.checks[0]!, downSince: minutesAgo(12), uptime30d: { runs: 400, failed: 6, percent: 98.5 } } as never;
    const outages = [
      { id: "o1", serviceId: "portal", serviceName: "Customer portal", checkId: "portal-c", checkName: "portal-c check", startedAt: minutesAgo(12), resolvedAt: null, failure: "unexpected_status", statusCode: 503, failedRuns: 3, delivered: ["email:2", "slack:failed"], closedBy: null },
      { id: "o2", serviceId: "portal", serviceName: "Customer portal", checkId: "portal-c", checkName: "portal-c check", startedAt: minutesAgo(600), resolvedAt: minutesAgo(570), failure: "timeout", statusCode: null, failedRuns: 6, delivered: ["muted", "resolved:email:2"], closedBy: "recovered" },
    ];
    const board = overview([down], { alerts: { email: true, slack: "hooks.slack.com/…/abcd", webhook: null, afterFailures: 2 }, outages });
    const f = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.body) return json(board);
      const body = JSON.parse(String(init.body)) as { action: string };
      if (body.action === "save_alerts") return json({ ok: true, webhookSecret: "whsec_once" });
      if (body.action === "test_alert") return json({ ok: true, delivered: ["email:2", "slack"] });
      return json({ ok: true, alertsMutedUntil: null });
    });
    vi.stubGlobal("fetch", f);
    render(createElement(WatchPanel, { prefillAppId: null }));
    expect(await screen.findByText("Down for 12 minutes")).toBeTruthy();
    expect(screen.getByText(/98\.5% of 400 runs passed in 30 days/)).toBeTruthy();
    const list = screen.getByRole("list", { name: "Outages, newest first" });
    expect(within(list).getByText("down for 12 minutes")).toBeTruthy();
    expect(within(list).getByText("Because it answered with status 503. Told: email to 2 people, Slack (failed).")).toBeTruthy();
    expect(within(list).getByText("Because it did not answer in time. Told: nobody (alerts were muted); on recovery: email to 2 people.")).toBeTruthy();
    expect(screen.getByText(/Alerts go to email to owners and admins, Slack \(hooks\.slack\.com\/…\/abcd\)\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Send a test" }));
    expect(await screen.findByText("Test sent to email to 2 people, Slack.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Change alerts" }));
    // The saved Slack address is never put back in the field.
    expect((screen.getByLabelText(/Slack incoming webhook/) as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText(/Signed webhook/), { target: { value: "https://ops.acme.com/hooks/watch" } });
    fireEvent.change(screen.getByLabelText(/A check is down after/), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save alerts" }));
    expect(await screen.findByText("whsec_once")).toBeTruthy();
    const saved = f.mock.calls.map((c) => c[1]?.body).filter(Boolean).map((b) => JSON.parse(String(b))).find((b) => b.action === "save_alerts");
    expect(saved).toEqual({ action: "save_alerts", email: true, afterFailures: 3, webhookUrl: "https://ops.acme.com/hooks/watch" });

    fireEvent.change(screen.getByLabelText("Mute alerts for"), { target: { value: "240" } });
    await waitFor(() => expect(f.mock.calls.some((c) => String(c[1]?.body ?? "").includes('"mute_service"') && String(c[1]?.body).includes('"minutes":240'))).toBe(true));
  });
});

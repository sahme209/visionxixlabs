import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { parseBatchActionInput, runBatchAction, type EvidenceWriter } from "../batchActions";
import { validateSchedulerUrl } from "../schedulerHttp";
import { publicBatchError } from "../batchProviders";
import type { SchedulerAdapter } from "../schedulerTypes";

const input = { jobId: "12", action: "trigger" as const, reason: "Re-run after the upstream fix" };
function adapter(over: Partial<SchedulerAdapter> = {}): SchedulerAdapter {
  return { listJobs: vi.fn(), listRuns: vi.fn(), trigger: vi.fn(async () => ({ runId: "99" })), setPaused: vi.fn(async (_id: string, p: boolean) => ({ paused: p })), cancel: vi.fn(async (_id: string, runId: string) => ({ runId, stopping: true as const })), ...over } as SchedulerAdapter;
}
function evidence(fail = false) {
  const rows: Array<{ kind: string; outcome: string; detailJson: Record<string, unknown>; correlationId: string }> = [];
  const writer: EvidenceWriter = { create: vi.fn(async ({ data }) => { if (fail) throw new Error("db down"); rows.push(data as never); return data; }) };
  return { rows, writer };
}
const base = { organizationId: "org", actorUserId: "u1", provider: "databricks" as const, guard: async () => {} };

describe("parseBatchActionInput", () => {
  it("requires a known action, a bounded job id and a written reason", () => {
    expect(parseBatchActionInput(input)).toEqual(input);
    expect(parseBatchActionInput({ ...input, action: "delete" })).toBeNull();
    expect(parseBatchActionInput({ ...input, reason: " " })).toBeNull();
    expect(parseBatchActionInput({ ...input, jobId: "a\nb" })).toBeNull();
    expect(parseBatchActionInput([])).toBeNull();
  });
});

describe("runBatchAction", () => {
  it("writes the requested record before the provider call, then the outcome under the same id", async () => {
    const ev = evidence(); const s = adapter();
    const order: string[] = [];
    (ev.writer.create as ReturnType<typeof vi.fn>).mockImplementation(async ({ data }: { data: { kind: string } }) => { order.push(data.kind); ev.rows.push(data as never); });
    (s.trigger as ReturnType<typeof vi.fn>).mockImplementation(async () => { order.push("provider"); return { runId: "99" }; });
    const result = await runBatchAction({ ...base, input, evidence: ev.writer, load: async () => ({ scheduler: s, metadata: { actionsEnabled: true } }) });
    expect(result).toMatchObject({ ok: true, runId: "99" });
    expect(order).toEqual(["batch.trigger.requested", "provider", "batch.trigger.completed"]);
    expect(new Set(ev.rows.map((r) => r.correlationId)).size).toBe(1);
    expect(ev.rows[0].detailJson).toMatchObject({ reason: input.reason, provider: "databricks", jobId: "12" });
  });
  it("does nothing when the evidence record cannot be written", async () => {
    const s = adapter();
    const result = await runBatchAction({ ...base, input, evidence: evidence(true).writer, load: async () => ({ scheduler: s, metadata: { actionsEnabled: true } }) });
    expect(result).toEqual({ ok: false, status: 503, error: "batch_evidence_unavailable" });
    expect(s.trigger).not.toHaveBeenCalled();
  });
  it("refuses on a read-only connection without writing anything", async () => {
    const ev = evidence(); const s = adapter();
    const result = await runBatchAction({ ...base, input, evidence: ev.writer, load: async () => ({ scheduler: s, metadata: { actionsEnabled: false } }) });
    expect(result).toMatchObject({ ok: false, status: 409, error: "batch_actions_not_allowed" });
    expect(ev.rows).toHaveLength(0);
  });
  it("records a guard refusal as refused", async () => {
    const ev = evidence();
    const s = adapter({ setPaused: vi.fn(async () => { throw new Error("governance_execution_coverage_unavailable"); }) });
    const result = await runBatchAction({ ...base, input: { ...input, action: "pause" }, evidence: ev.writer, load: async () => ({ scheduler: s, metadata: { actionsEnabled: true } }) });
    expect(result).toMatchObject({ ok: false, status: 409, error: "governance_execution_coverage_unavailable" });
    expect(ev.rows.map((r) => [r.kind, r.outcome])).toEqual([["batch.pause.requested", "skipped"], ["batch.pause.refused", "rejected"]]);
  });
  it("marks an unconfirmed provider outcome as unknown and hides raw errors", async () => {
    const ev = evidence();
    const s = adapter({ trigger: vi.fn(async () => { throw new Error("databricks_trigger_outcome_unknown"); }) });
    const r1 = await runBatchAction({ ...base, input, evidence: ev.writer, load: async () => ({ scheduler: s, metadata: { actionsEnabled: true } }) });
    expect(r1).toMatchObject({ ok: false, status: 502, error: "databricks_trigger_outcome_unknown" });
    expect(ev.rows[1].detailJson).toMatchObject({ outcomeUnknown: true });
    const raw = adapter({ trigger: vi.fn(async () => { throw new Error("ECONNRESET https://secret.internal"); }) });
    const r2 = await runBatchAction({ ...base, input, evidence: evidence().writer, load: async () => ({ scheduler: raw, metadata: { actionsEnabled: true } }) });
    expect(r2).toMatchObject({ error: "databricks_connection_failed" });
  });
});

describe("URL and error boundaries", () => {
  const publicDns = async () => ["8.8.8.8"];
  it("accepts public HTTPS with the allowed path only", async () => {
    expect(await validateSchedulerUrl("https://ctm.example.com:8443/automation-api/", "controlm", /^\/automation-api\/?$/, publicDns)).toBe("https://ctm.example.com:8443/automation-api");
    await expect(validateSchedulerUrl("http://ctm.example.com/automation-api", "controlm", /^\/automation-api\/?$/, publicDns)).rejects.toThrow("controlm_https_url_required");
    await expect(validateSchedulerUrl("https://ctm.example.com/other", "controlm", /^\/automation-api\/?$/, publicDns)).rejects.toThrow("controlm_base_url_invalid");
    await expect(validateSchedulerUrl("https://k.example.com", "kubernetes", /^\/?$/, async () => ["10.0.0.5"])).rejects.toThrow("kubernetes_private_host_blocked");
    await expect(validateSchedulerUrl("https://api.cluster.local", "kubernetes", /^\/?$/, publicDns)).rejects.toThrow("kubernetes_private_host_blocked");
  });
  it("only passes through codes owned by the provider", () => {
    expect(publicBatchError("control_m", new Error("controlm_access_denied:401"))).toBe("controlm_access_denied");
    expect(publicBatchError("kubernetes_cronjobs", new Error("prefect_api_failed:500"))).toBe("kubernetes_cronjobs_connection_failed");
    expect(publicBatchError("databricks", new Error("scheduler_private_host_blocked"))).toBe("scheduler_private_host_blocked");
  });
});

describe("stopping a run", () => {
  const stop = { jobId: "12", action: "cancel" as const, reason: "Stuck on the upstream export", runId: "77" };
  it("needs the run it stops", () => {
    expect(parseBatchActionInput(stop)).toEqual(stop);
    expect(parseBatchActionInput({ ...stop, runId: undefined })).toBeNull();
    expect(parseBatchActionInput({ ...stop, runId: "a/b" })).toBeNull();
    expect(parseBatchActionInput({ ...input, runId: "77" })).toEqual(input);
  });
  it("records the run before asking the scheduler, then the accepted stop", async () => {
    const ev = evidence();
    const cancel = vi.fn(async (_j: string, runId: string) => ({ runId, stopping: true as const }));
    const result = await runBatchAction({ ...base, input: stop, evidence: ev.writer, load: async () => ({ scheduler: adapter({ cancel }), metadata: { actionsEnabled: true } }) });
    expect(result).toMatchObject({ ok: true, runId: "77", stopping: true });
    expect(cancel).toHaveBeenCalledWith("12", "77");
    expect(ev.rows.map((r) => r.kind)).toEqual(["batch.cancel.requested", "batch.cancel.completed"]);
    expect(ev.rows[0].detailJson).toMatchObject({ action: "cancel", runId: "77", reason: stop.reason });
  });
  it("records a run that already ended as a failed stop, not a stop", async () => {
    const ev = evidence();
    const cancel = vi.fn(async () => { throw new Error("databricks_run_not_running"); });
    const result = await runBatchAction({ ...base, input: stop, evidence: ev.writer, load: async () => ({ scheduler: adapter({ cancel }), metadata: { actionsEnabled: true } }) });
    expect(result).toMatchObject({ ok: false, status: 502, error: "databricks_run_not_running" });
    expect(ev.rows.map((r) => r.kind)).toEqual(["batch.cancel.requested", "batch.cancel.failed"]);
  });
});

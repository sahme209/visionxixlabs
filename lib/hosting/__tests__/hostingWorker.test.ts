import { describe, expect, it } from "vitest";
import { isWorkerRelease, validateWorker, workerJson, workerOf } from "@/lib/hosting/hostingWorker";

const clear = { domains: 0, previewsEnabled: false, branchPreviews: false, gradualRollouts: false, canaryRunning: false };

describe("background workers", () => {
  it("reads only a well-formed saved setting", () => {
    expect(workerOf(null)).toBeNull();
    expect(workerOf({ worker: true })).toBeNull();
    expect(workerOf({ worker: { since: "nope" } })).toBeNull();
    expect(workerOf({ worker: { since: "2026-12-12T09:00:00.000Z", by: "u1" } })).toEqual({ since: "2026-12-12T09:00:00.000Z" });
  });

  it("turns on only when nothing needs an address or splits traffic", () => {
    expect(validateWorker({ on: true }, clear)).toEqual({ ok: true, on: true });
    expect(validateWorker({ on: false }, { ...clear, domains: 2 })).toEqual({ ok: true, on: false });
    expect(validateWorker({ on: true }, { ...clear, domains: 1 })).toEqual({ ok: false, error: "worker_has_domains" });
    expect(validateWorker({ on: true }, { ...clear, previewsEnabled: true })).toEqual({ ok: false, error: "worker_previews_on" });
    expect(validateWorker({ on: true }, { ...clear, branchPreviews: true })).toEqual({ ok: false, error: "worker_branch_previews_on" });
    expect(validateWorker({ on: true }, { ...clear, gradualRollouts: true })).toEqual({ ok: false, error: "worker_no_gradual_rollouts" });
    expect(validateWorker({ on: true }, { ...clear, canaryRunning: true })).toEqual({ ok: false, error: "worker_canary_running" });
    expect(validateWorker({ on: "yes" }, clear)).toEqual({ ok: false, error: "worker_invalid" });
    expect(validateWorker(null, clear)).toEqual({ ok: false, error: "worker_invalid" });
  });

  it("stores and round-trips the setting", () => {
    const json = workerJson({ since: "2026-12-12T09:00:00.000Z", by: "u1" });
    expect(json).toEqual({ worker: { since: "2026-12-12T09:00:00.000Z", by: "u1" } });
    expect(workerOf(json)).toEqual({ since: "2026-12-12T09:00:00.000Z" });
    expect(workerJson(null)).toEqual({});
  });

  it("applies only to releases", () => {
    const w = { since: "2026-12-12T09:00:00.000Z" };
    expect(isWorkerRelease(w, "release")).toBe(true);
    expect(isWorkerRelease(w, "preview")).toBe(false);
    expect(isWorkerRelease(null, "release")).toBe(false);
  });
});

// Manual live acceptance for one batch scheduler adapter. Skipped unless LIVE_BATCH_PROVIDER is set.
// LIVE_BATCH_INPUT is JSON { baseUrl, token, namespace?, ca?, job, pauseJob? }; keep it out of shell history and commits.
// It lists jobs and runs, then (only with LIVE_BATCH_WRITE=1) runs `job` now and pauses + resumes `pauseJob`.
// The transport here talks to local test instances (http or a private CA), which the product transport refuses on purpose.
import { it, expect } from "vitest";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BATCH_DESCRIPTORS, type BatchProvider } from "@/lib/integrations/batch/batchProviders";
import type { SchedulerTransport } from "@/lib/integrations/batch/schedulerHttp";

function localTransport(ca?: string): SchedulerTransport {
  return (req) => new Promise((resolve, reject) => {
    const url = new URL(req.url);
    const payload = req.body === undefined ? undefined : Buffer.from(JSON.stringify(req.body));
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const r = send(url, { method: req.method, headers: { accept: "application/json", ...(payload ? { "content-type": "application/json" } : {}), ...req.headers }, ...(ca ? { ca } : {}) }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => { const t = Buffer.concat(chunks).toString("utf8"); let body: unknown = null; try { body = t ? JSON.parse(t) : null; } catch { body = t.slice(0, 300); } resolve({ status: res.statusCode ?? 0, body }); });
    });
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });
}

it.skipIf(!process.env.LIVE_BATCH_PROVIDER)("live batch scheduler", async () => {
  const provider = process.env.LIVE_BATCH_PROVIDER as BatchProvider;
  const input = JSON.parse(process.env.LIVE_BATCH_INPUT!) as { baseUrl: string; token: string; namespace?: string; ca?: string; job: string; pauseJob?: string };
  const transport = localTransport(input.ca);
  const guard = async () => { /* the live harness stands in for the route's authority checks */ };
  const s = BATCH_DESCRIPTORS[provider].scheduler({ baseUrl: input.baseUrl, token: input.token, namespace: input.namespace }, guard, transport);
  const readOnly = BATCH_DESCRIPTORS[provider].scheduler({ baseUrl: input.baseUrl, token: input.token, namespace: input.namespace }, undefined, transport);
  const out: Record<string, unknown> = { provider };
  out.jobs = await s.listJobs();
  out.runsBefore = await s.listRuns(input.job);
  await expect(readOnly.trigger(input.job)).rejects.toThrow(/_action_authority_unavailable$/);
  if (process.env.LIVE_BATCH_WRITE === "1") {
    out.trigger = await s.trigger(input.job);
    await new Promise((r) => setTimeout(r, 1500));
    out.runsAfter = await s.listRuns(input.job);
    if (input.pauseJob) {
      out.pause = await s.setPaused(input.pauseJob, true);
      out.jobsPaused = (await s.listJobs()).find((j) => j.id === input.pauseJob);
      out.resume = await s.setPaused(input.pauseJob, false);
      out.jobsResumed = (await s.listJobs()).find((j) => j.id === input.pauseJob);
    }
  }
  writeFileSync(process.env.LIVE_OUT ?? join(tmpdir(), `v19-live-batch-${provider}.json`), JSON.stringify(out, null, 1));
  expect(Array.isArray(out.jobs)).toBe(true);
}, 60000);

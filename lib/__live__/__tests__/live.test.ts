// Manual live acceptance for a release-signal provider. Skipped unless LIVE_PROVIDER is set.
// LIVE_INPUT is the connect form JSON (keep it out of shell history and commits); output goes to LIVE_OUT.
import { it, expect, vi } from "vitest";

// In sandboxes where only an HTTPS proxy resolves names, LIVE_PROXY_DNS=1 makes the SSRF guard's DNS lookup
// return a public placeholder address. The real request still goes to the vendor through the proxy.
vi.mock("node:dns/promises", async (orig) => {
  const real = await orig<typeof import("node:dns/promises")>();
  if (!process.env.LIVE_PROXY_DNS) return real;
  const lookup = async () => [{ address: "8.8.8.8", family: 4 }];
  return { ...real, lookup, default: { ...real, lookup } };
});
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SIGNAL_DESCRIPTORS, type SignalProvider } from "@/lib/integrations/signals/signalProviders";
import { readReleaseSignals } from "@/lib/integrations/signals/releaseSignals";
import { CI_JOB_READERS, CI_PROVIDERS } from "@/lib/axiom/agentRuntime/ciJobsObservation";
it.skipIf(!process.env.LIVE_PROVIDER)("live", async () => {
  const p = process.env.LIVE_PROVIDER as SignalProvider;
  const d = SIGNAL_DESCRIPTORS[p];
  const { settings, secret } = await d.parse(JSON.parse(process.env.LIVE_INPUT!));
  const n = await d.probe(settings, secret, { organizationId: "live-test", now: new Date() });
  const signals = await readReleaseSignals(async (q) => { if (q !== p) throw new Error("not_connected"); return { settings: settings as Record<string, string>, secret, organizationId: "live-test" }; }, { release: "live", verifyChecks: null, now: new Date() });
  // CI providers are read as job results rather than release signals; record those too.
  const ciJobs = (CI_PROVIDERS as readonly string[]).includes(p) ? await CI_JOB_READERS[p as (typeof CI_PROVIDERS)[number]]({ settings: settings as Record<string, string>, secret }) : undefined;
  writeFileSync(process.env.LIVE_OUT ?? join(tmpdir(), "v19-live-signal.json"), JSON.stringify({ provider: p, probe: n, ciJobs, signals: { incidents: signals.incidents, monitors: signals.monitors, newIssues: signals.newIssues, verdict: signals.verification } }, null, 1));
  expect(typeof n).toBe("number");
}, 60000);

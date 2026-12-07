/**
 * Pure: should V19 Watch turn a flag change back off?
 *
 * V19 Watch judges releases (deployments). A flag change is not a release, so this judges each Watch service in
 * the flag's environment on its check runs and traffic since the flag change's first step, against the 24 hours
 * before it, with the same rules Watch uses for releases (lib/watch/watchKernel.ts releaseHealth). It only blames
 * the flag when that is fair:
 *  - a release that went live after the flag change started is Watch's to judge and roll back, not the flag's;
 *  - a service that was already failing before the flag change started is not made worse by it.
 * Any remaining service that is failing reverts the flag. Degraded or unknown never does.
 */
import { releaseHealth, type ProbeSample, type Traffic, type WatchVerdict } from "@/lib/watch/watchKernel";

export interface FlagServiceEvidence {
  service: string;
  /** A V19 deployment of the service's repository went live in this environment after the flag change started. */
  releasedAfterStart: boolean;
  probesSince: readonly ProbeSample[];
  probesBefore: readonly ProbeSample[];
  trafficSince: Traffic | null;
  trafficBefore: Traffic | null;
}

export type FlagServiceOutcome = "failing" | "failing_before" | "release_after_start" | Exclude<WatchVerdict, "failing">;

export interface FlagHealthJudgement {
  revert: boolean;
  /** Reasons for the revert, one line per failing service ("Checkout API: 2 checks have failed..."). */
  reasons: string[];
  services: { service: string; outcome: FlagServiceOutcome }[];
}

const RELEASE_WORDS: [RegExp, string][] = [
  [/since this release went live/g, "since the flag change started"],
  [/in line with the release before/g, "in line with before the flag change"],
];

function flagWording(reason: string): string {
  return RELEASE_WORDS.reduce((s, [re, to]) => s.replace(re, to), reason);
}

export function judgeFlagRollout(evidence: readonly FlagServiceEvidence[]): FlagHealthJudgement {
  const services: FlagHealthJudgement["services"] = [];
  const reasons: string[] = [];
  for (const e of evidence) {
    if (e.releasedAfterStart) { services.push({ service: e.service, outcome: "release_after_start" }); continue; }
    const now = releaseHealth({ probes: e.probesSince, baselineProbes: e.probesBefore, traffic: e.trafficSince, baselineTraffic: e.trafficBefore });
    if (now.verdict !== "failing") { services.push({ service: e.service, outcome: now.verdict }); continue; }
    const before = releaseHealth({ probes: e.probesBefore, baselineProbes: [], traffic: e.trafficBefore, baselineTraffic: null });
    if (before.verdict === "failing") { services.push({ service: e.service, outcome: "failing_before" }); continue; }
    services.push({ service: e.service, outcome: "failing" });
    reasons.push(`${e.service}: ${now.reasons.map(flagWording).join(" ")}`.slice(0, 300));
  }
  return { revert: reasons.length > 0, reasons: reasons.slice(0, 5), services };
}

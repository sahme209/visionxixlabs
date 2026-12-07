import type { BfChange } from "@/lib/changes/blastField";

/**
 * Sample staged rollout for the Blast field picture on the public change safety page. Every name
 * here is made up. The date is fixed so the picture is the same on every render.
 */
export const BF_SAMPLE_NOW = new Date("2026-12-05T15:30:00Z");
const policy = { staged: true, firstStageMaxPercent: 10, bakeMinutes: 30 };
const base = { environment: "Production", kind: "feature_flag", target: "checkout.new-tax-engine", summary: "Turn on the new tax engine", blockedReason: null, rollout: "sample-rollout", stagePolicy: policy };

/** Asked for half of customers first (refused), then 5%, then 25% which is still being watched. */
export const BF_SAMPLE_CHANGES: BfChange[] = [
  { ...base, id: "s1", blastRadiusPercent: 50, status: "blocked", blockedReason: "first_stage_too_wide", createdAt: "2026-12-05T13:02:00Z", appliedAt: null },
  { ...base, id: "s2", blastRadiusPercent: 5, status: "applied", createdAt: "2026-12-05T13:10:00Z", appliedAt: "2026-12-05T13:14:00Z" },
  { ...base, id: "s3", blastRadiusPercent: 25, status: "applied", createdAt: "2026-12-05T15:08:00Z", appliedAt: "2026-12-05T15:12:00Z" },
];

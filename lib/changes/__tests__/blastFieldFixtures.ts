/** Sample staged rollouts for the Blast field tests and previews. */
import type { BfChange } from "@/lib/changes/blastField";

export const BF_NOW = new Date("2026-12-05T15:30:00Z");
const policy = { staged: true, firstStageMaxPercent: 10, bakeMinutes: 30 };
const base = { environment: "Production", kind: "feature_flag", target: "checkout.new-tax-engine", summary: "Turn on the new tax engine", blockedReason: null, rollout: "9d1e77aa01bc", stagePolicy: policy };

/** Asked for 50% first (refused), then 5%, then 25% which is still baking. */
export const BF_BAKING: BfChange[] = [
  { ...base, id: "g1", blastRadiusPercent: 50, status: "blocked", blockedReason: "first_stage_too_wide", createdAt: "2026-12-05T13:02:00Z", appliedAt: null },
  { ...base, id: "g2", blastRadiusPercent: 5, status: "applied", createdAt: "2026-12-05T13:10:00Z", appliedAt: "2026-12-05T13:14:00Z" },
  { ...base, id: "g3", blastRadiusPercent: 25, status: "applied", createdAt: "2026-12-05T15:08:00Z", appliedAt: "2026-12-05T15:12:00Z" },
];
/** A config change whose second stage was halted by its health check. */
export const BF_HALTED: BfChange[] = [
  { ...base, id: "h1", kind: "config", target: "payments.retry-policy", summary: "Raise retry ceiling to 5", rollout: "ab12cd34ef56", blastRadiusPercent: 10, status: "applied", createdAt: "2026-12-04T09:00:00Z", appliedAt: "2026-12-04T09:05:00Z" },
  { ...base, id: "h2", kind: "config", target: "payments.retry-policy", summary: "Raise retry ceiling to 5", rollout: "ab12cd34ef56", blastRadiusPercent: 40, status: "halted", createdAt: "2026-12-04T10:00:00Z", appliedAt: "2026-12-04T10:02:00Z" },
];
/** Fully rolled out, and one first stage still waiting for approval. */
export const BF_DONE: BfChange[] = [10, 50, 100].map((p, i) => ({ ...base, id: `d${i}`, target: "search.ranker-v3", summary: "Ranker v3", rollout: "77aa", blastRadiusPercent: p, status: "applied", createdAt: `2026-12-03T1${i}:00:00Z`, appliedAt: `2026-12-03T1${i}:05:00Z` }));
export const BF_WAITING: BfChange[] = [{ ...base, id: "w1", target: "ledger.schema", kind: "database", summary: "Add settlement index", rollout: "5501", blastRadiusPercent: 10, status: "awaiting_approval", createdAt: "2026-12-05T15:20:00Z", appliedAt: null }];
export const BF_ALL: BfChange[] = [...BF_BAKING, ...BF_HALTED, ...BF_DONE, ...BF_WAITING,
  { ...base, id: "u1", environment: "Staging", target: "x", summary: "unstaged", rollout: "0", stagePolicy: { staged: false, firstStageMaxPercent: 10, bakeMinutes: 0 }, blastRadiusPercent: 100, status: "applied", createdAt: "2026-12-05T15:25:00Z", appliedAt: "2026-12-05T15:25:00Z" },
  { ...base, id: "r1", target: "only.refused", summary: "refused only", rollout: "1", blastRadiusPercent: 80, status: "blocked", blockedReason: "first_stage_too_wide", createdAt: "2026-12-05T15:26:00Z", appliedAt: null },
];

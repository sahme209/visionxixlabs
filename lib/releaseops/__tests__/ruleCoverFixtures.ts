import type { CoverData, CvRule } from "../ruleCover";

export const CV_NOW = new Date("2026-12-09T15:00:00.000Z");
const rule = (id: string, repositoryId: string, environmentId: string, branchPattern: string, over: Partial<CvRule> = {}): CvRule => ({
  id, repositoryId, environmentId, branchPattern, enabled: true, priority: 100,
  requirePrLink: false, requireTestsPassing: false, requirePromotionFromEnvironmentId: null, requireSignedCommits: false, requireIndependentApprover: false,
  requireHumanReviewForAgentChanges: false, requireChangeTicket: false, requireCodeowners: false, requireReleaseTag: false,
  createdAt: "2026-11-20T10:00:00.000Z", updatedAt: "2026-11-20T10:00:00.000Z", ...over,
});
const strict = { requirePrLink: true, requireTestsPassing: true, requireSignedCommits: true, requireIndependentApprover: true, requireHumanReviewForAgentChanges: true, requireChangeTicket: true };

export const CV_DATA: CoverData = {
  repositories: [{ id: "web", name: "acme/web" }, { id: "api", name: "acme/api" }, { id: "docs", name: "acme/docs" }, { id: "infra", name: "acme/infra" }],
  environments: [{ id: "dev", name: "Development", tier: "dev" }, { id: "stg", name: "Staging", tier: "staging" }, { id: "prod", name: "Production", tier: "prod" }],
  rules: [
    rule("r1", "web", "dev", "*", { requireTestsPassing: true }),
    rule("r2", "web", "stg", "main", { requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: "dev" }),
    rule("r3", "web", "prod", "main", { ...strict, requirePromotionFromEnvironmentId: "stg", requiredCheckNames: ["v19/tests", "build"], updatedAt: "2026-12-02T08:30:15.000Z" }),
    rule("r4", "web", "prod", "release/*", { ...strict, requirePromotionFromEnvironmentId: "stg", requireReleaseTag: true, priority: 200, createdAt: "2026-11-25T09:00:00.000Z", updatedAt: "2026-11-25T09:00:00.000Z" }),
    rule("r5", "api", "stg", "main", { requirePrLink: true, requireTestsPassing: true }),
    rule("r6", "api", "prod", "main", { requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: "stg" }),
    rule("r7", "docs", "prod", "main", { requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: "stg", enabled: false }),
    rule("r8", "infra", "prod", "main", { ...strict, requirePromotionFromEnvironmentId: "stg", requireCodeowners: true }),
  ],
};

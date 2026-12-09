import { describe, expect, it, vi } from "vitest";

// A missing or failing table must never break the Settings page: the reader answers null.
vi.mock("@/lib/db", () => ({ prisma: { orgMembership: { findMany: async () => [] }, user: { findMany: async () => [] } } }));
vi.mock("@/lib/iam/companySignInFacts", () => ({ readMemberSignIns: async () => new Map() }));

import { readTwoStepCoverage, readTwoStepPreview } from "@/lib/iam/twoStepCoverageFacts";

describe("two-step coverage reader", () => {
  it("answers null instead of throwing when the session policy can't be read", async () => {
    await expect(readTwoStepCoverage("org_1", new Date())).resolves.toBeNull();
  });
  it("still previews from members and sign-ins alone", async () => {
    await expect(readTwoStepPreview("org_1", new Date())).resolves.toEqual([]);
  });
});

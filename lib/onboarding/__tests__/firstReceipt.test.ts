import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evidencePackHref, showFirstReceipt, type FirstDeploy } from "../firstReceipt";

const sha = "a".repeat(40);
const d = (over: Partial<FirstDeploy> = {}): FirstDeploy => ({ repository: "acme/api", commit: sha, environment: "Staging", outcome: "Succeeded", at: "2026-12-01T10:00:00Z", ...over });

describe("first receipt", () => {
  it("links to the evidence pack for the exact repository and full commit", () => {
    expect(evidencePackHref(d())).toBe(`/api/control/releases/evidence-pack?repository=acme%2Fapi&commit=${sha}`);
    expect(evidencePackHref(d(), "json")).toMatch(/format=json$/);
  });
  it("has no link without a full commit or with a malformed repository", () => {
    expect(evidencePackHref(d({ commit: null }))).toBeNull();
    expect(evidencePackHref(d({ commit: "abc123" }))).toBeNull();
    expect(evidencePackHref(d({ repository: "acme" }))).toBeNull();
  });
  it("shows for two weeks after the first deploy only", () => {
    expect(showFirstReceipt(d(), new Date("2026-12-05T00:00:00Z"))).toBe(true);
    expect(showFirstReceipt(d(), new Date("2026-12-16T00:00:00Z"))).toBe(false);
    expect(showFirstReceipt(d({ commit: null }), new Date("2026-12-05T00:00:00Z"))).toBe(false);
    expect(showFirstReceipt(null, new Date())).toBe(false);
  });
  it("uses the same repository and commit rules as the evidence-pack route", () => {
    const service = readFileSync("lib/releaseops/releaseEvidenceService.ts", "utf8");
    expect(service).toContain("EVIDENCE_REPO = /^[A-Za-z0-9_.-]{1,100}\\/[A-Za-z0-9_.-]{1,100}$/");
    expect(service).toContain("EVIDENCE_SHA = /^[0-9a-fA-F]{40}$/");
  });
});

it("links to the release record page for a full commit only", async () => {
  const { releaseRecordHref } = await import("@/lib/onboarding/firstReceipt");
  expect(releaseRecordHref({ repository: "acme/api", commit: "A".repeat(40) })).toBe(`/control/releases/record?repository=acme%2Fapi&commit=${"a".repeat(40)}`);
  expect(releaseRecordHref({ repository: "acme/api", commit: "abc" })).toBeNull();
  expect(releaseRecordHref({ repository: "not a repo", commit: "a".repeat(40) })).toBeNull();
});

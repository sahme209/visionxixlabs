import { describe, expect, it } from "vitest";
import { ENVIRONMENT_TIER_CHOICES, environmentSlugProblem, slugFromName, tierFromName } from "../environmentSlug";
import { ALL_ENVIRONMENT_TIERS } from "../environmentCreateResponder";

describe("new environment naming", () => {
  it("offers exactly the tiers the server accepts", () => {
    expect([...ENVIRONMENT_TIER_CHOICES]).toEqual([...ALL_ENVIRONMENT_TIERS]);
  });
  it("makes a slug from the display name", () => {
    expect(slugFromName("EU Production")).toBe("eu-production");
    expect(slugFromName("--")).toBe("");
  });
  it("explains a slug the server would refuse", () => {
    expect(environmentSlugProblem("")).toBeNull();
    expect(environmentSlugProblem("prod-eu")).toBeNull();
    expect(environmentSlugProblem("-prod")).toMatch(/lowercase letters/);
    expect(environmentSlugProblem("a".repeat(33))).toMatch(/32 characters/);
  });
  it("suggests the tier the name means", () => {
    expect(tierFromName("EU Production")).toBe("prod");
    expect(tierFromName("Pre-production")).toBe("preprod");
    expect(tierFromName("preprod")).toBe("preprod");
    expect(tierFromName("Staging (blue)")).toBe("stage");
    expect(tierFromName("QA 2")).toBe("qa");
    expect(tierFromName("UAT")).toBe("uat");
    expect(tierFromName("Integration testing")).toBe("test");
    expect(tierFromName("Developer sandbox")).toBe("dev");
    expect(tierFromName("Payments")).toBeNull();
    expect(tierFromName("Product demo")).toBeNull();
  });
});

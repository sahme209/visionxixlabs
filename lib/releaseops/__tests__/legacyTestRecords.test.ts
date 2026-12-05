import { expect, it } from "vitest";
import { isLegacyTestReleaseTitle } from "../legacyTestRecords";

it("hides Axiom-era acceptance runs and nothing a customer would name", () => {
  expect(isLegacyTestReleaseTitle("Axiom live release acceptance — synthetic checkout")).toBe(true);
  expect(isLegacyTestReleaseTitle("axiom synthetic release")).toBe(true);
  expect(isLegacyTestReleaseTitle("Checkout 2.4 to production")).toBe(false);
  expect(isLegacyTestReleaseTitle("Add synthetic monitoring to checkout")).toBe(false);
  expect(isLegacyTestReleaseTitle("Axiom adapter upgrade")).toBe(false);
});

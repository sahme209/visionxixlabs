import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import ChangeSafetyPage, { metadata } from "../page";
import { ROI_DEFAULTS, clampInputs, estimateRoi } from "@/lib/marketing/changeSafetyRoi";

describe("/change-safety", () => {
  const html = renderToStaticMarkup(createElement(ChangeSafetyPage));

  it("cites a source for every loss figure it shows", () => {
    for (const host of ["axios.com", "sec.gov", "fca.org.uk", "blog.cloudflare.com", "itic-corp.com"]) expect(html).toContain(host);
    expect(html).toContain("$5.4B");
    expect(html).toContain("$460M");
  });

  it("does not claim compliance or certification", () => {
    expect(html).toMatch(/measured, not certified/);
    expect(html).toMatch(/does not make you compliant/);
    expect(html).not.toMatch(/(guarantees?|ensures?) compliance|certified for|DORA[- ]compliant|SOX[- ]compliant/i);
  });

  it("says detection depends on delivered audit logs", () => {
    expect(html).toMatch(/only when those audit logs are delivered/);
  });

  it("sends buyers to self-serve sign-in, not a sales form", () => {
    expect(html).toContain('href="/auth/signin?callbackUrl=%2Fcontrol"');
    expect(html).not.toMatch(/contact sales|book a demo|talk to sales/i);
  });

  it("has a description and canonical", () => {
    expect(metadata.alternates?.canonical).toBe("/change-safety");
    expect(String(metadata.description)).toMatch(/outside it/);
  });
});

describe("change-safety ROI estimate", () => {
  it("computes the example figures with visible arithmetic", () => {
    const r = estimateRoi(ROI_DEFAULTS);
    expect(r.lossToday).toBe(3_600_000);
    expect(r.containedSaving).toBeCloseTo(1_620_000);
    expect(r.reviewHoursPerYear).toBe(624);
    expect(r.reviewSaving).toBeCloseTo(44_928);
    expect(r.total).toBeCloseTo(1_664_928);
    expect(r.formulas.contained).toContain("$300,000/h");
    expect(r.formulas.contained).toContain("90% of the fleet spared");
  });

  it("saves nothing when no bad change is caught early", () => {
    expect(estimateRoi({ ...ROI_DEFAULTS, caughtAtFirstStage: 0 }).containedSaving).toBe(0);
  });

  it("clamps typos and non-numbers instead of inflating the headline", () => {
    const c = clampInputs({ ...ROI_DEFAULTS, caughtAtFirstStage: 5, firstStageShare: 0, costPerHour: Number.NaN, changeOutagesPerYear: -3 });
    expect(c.caughtAtFirstStage).toBe(1);
    expect(c.firstStageShare).toBe(0.01);
    expect(c.costPerHour).toBe(0);
    expect(c.changeOutagesPerYear).toBe(0);
  });
});

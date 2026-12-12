import { describe, expect, it } from "vitest";
import { incidentSource, isNoisy, noiseAdvice, pageNoiseReport, type NoiseCounts, type NoisePageInput } from "../pageNoise";

const t0 = new Date("2026-12-01T10:00:00Z");
const min = (m: number) => new Date(t0.getTime() + m * 60_000);
const page = (incidentId: string, o: Partial<NoisePageInput> = {}): NoisePageInput => ({ incidentId, status: "resolved", stepIndex: 0, triggeredAt: t0, acknowledgedAt: null, title: "x", ...o });

describe("on-call alert noise", () => {
  it("reads the source from the incident id", () => {
    expect(incidentSource("grdinc_abc")).toBe("production_guard");
    expect(incidentSource("depinc_abc")).toBe("failed_deployment");
    expect(incidentSource("btinc_abc")).toBe("v19_batch");
    expect(incidentSource("inc_abc")).toBe("reported");
    expect(incidentSource("clxyz")).toBe("reported");
  });

  it("says nobody was paged", () => {
    const r = pageNoiseReport([], 30);
    expect(r.sources).toEqual([]);
    expect(r.line).toBe("Nobody was paged in the last 30 days.");
  });

  it("counts per source and calls a source noisy when most decided pages closed unanswered", () => {
    const pages = [
      ...[1, 2, 3, 4].map((i) => page(`grdinc_${i}`, { title: "checkout is failing V19 Watch on Production" })),
      page("grdinc_5", { acknowledgedAt: min(6), title: "checkout is failing V19 Watch on Production" }),
      page("depinc_1", { acknowledgedAt: min(2), stepIndex: 1, title: "Deploy failed" }),
      page("depinc_2", { status: "triggered", title: "Deploy failed 2" }),
      page("inc_1", { acknowledgedAt: min(10), title: "Customer report" }),
    ];
    const r = pageNoiseReport(pages, 30);
    expect(r.total).toMatchObject({ pages: 8, answered: 3, closedUnanswered: 4, open: 1, escalated: 1, medianMinutesToAnswer: 6 });
    const guard = r.sources.find((s) => s.source === "production_guard")!;
    expect(guard).toMatchObject({ pages: 5, answered: 1, closedUnanswered: 4, noisy: true, label: "Production guard" });
    expect(r.sources.find((s) => s.source === "failed_deployment")).toMatchObject({ pages: 2, open: 1, noisy: false });
    expect(r.repeats).toEqual([{ title: "checkout is failing V19 Watch on Production", source: "production_guard", pages: 5, answered: 1 }]);
    expect(r.line).toBe("8 pages in the last 30 days, 3 answered, 4 closed on their own before anyone answered. Most pages from production guard were not answered: check who is on call, or whether those alerts are worth waking someone for.");
  });

  it("needs enough decided pages before calling anything noisy", () => {
    expect(isNoisy({ pages: 3, answered: 0, closedUnanswered: 3, open: 0, escalated: 0, medianMinutesToAnswer: null })).toBe(false);
    expect(isNoisy({ pages: 4, answered: 2, closedUnanswered: 2, open: 0, escalated: 0, medianMinutesToAnswer: 1 })).toBe(true);
    expect(isNoisy({ pages: 5, answered: 3, closedUnanswered: 2, open: 0, escalated: 0, medianMinutesToAnswer: 1 })).toBe(false);
  });

  it("takes the median of an even count and never goes negative", () => {
    const r = pageNoiseReport([page("inc_1", { acknowledgedAt: min(2) }), page("inc_2", { acknowledgedAt: min(5) }), page("inc_3", { acknowledgedAt: new Date(t0.getTime() - 60_000) }), page("inc_4", { acknowledgedAt: min(9) })], 7);
    expect(r.total.medianMinutesToAnswer).toBe(4); // 0, 2, 5, 9 → 3.5 → 4
    expect(r.line).toBe("4 pages in the last 7 days, 4 answered.");
  });

  it("suggests where to look, most specific first, and only from what the pages show", () => {
    const slow = [1, 2, 3, 4].map((i) => page(`grdinc_s${i}`, { title: "checkout is slowly spending the Production error budget" }));
    const guard = pageNoiseReport(slow, 30).sources[0]!;
    expect(guard.advice).toEqual([{ text: expect.stringContaining("take medium out of the severities"), href: "/control/on-call?tab=escalation" }]);
    const watch = [1, 2, 3, 4].map((i) => page(`grdinc_w${i}`, { title: "checkout is failing V19 Watch on Production" }));
    expect(pageNoiseReport(watch, 30).sources[0]!.advice[0]).toMatchObject({ href: "/control/watch", text: expect.stringContaining("4 failing Watch checks recovered") });
    const reported = [1, 2, 3, 4].map((i) => page(`inc_${i}`));
    expect(pageNoiseReport(reported, 30).sources[0]!.advice[0]!.href).toBe("/control/on-call?tab=schedules");
    const deploys = [1, 2, 3, 4].map((i) => page(`depinc_${i}`));
    expect(pageNoiseReport(deploys, 30).sources[0]!.advice[0]!.text).toContain("re-ran them first");
  });

  it("flags escalation past the first step or slow answers, and says nothing for a healthy source", () => {
    const c = (o: Partial<NoiseCounts>): NoiseCounts => ({ pages: 4, answered: 4, closedUnanswered: 0, open: 0, escalated: 0, medianMinutesToAnswer: 2, ...o });
    expect(noiseAdvice("reported", c({ escalated: 2 }), false, [])).toEqual([{ text: "2 of 4 pages went past the first step before anyone answered. Check who the first step pages and how long it waits under Escalation.", href: "/control/on-call?tab=escalation" }]);
    expect(noiseAdvice("reported", c({ medianMinutesToAnswer: 45 }), false, [])[0]!.text).toContain("median of 45 minutes");
    expect(noiseAdvice("reported", c({}), false, [])).toEqual([]);
    expect(noiseAdvice("reported", c({ pages: 3, answered: 3, escalated: 3 }), false, [])).toEqual([]);
  });

  it("labels V19 Batch pages and points noisy ones at Batch flows", () => {
    const runs = [1, 2, 3, 4].map((i) => page(`btinc_${i}`, { title: `Batch flow nightly failed ${i}` }));
    const r = pageNoiseReport(runs, 30);
    const row = r.sources.find((s) => s.source === "v19_batch");
    expect(row).toMatchObject({ label: "V19 Batch", pages: 4, noisy: true });
    expect(row!.advice[0]!.href).toBe("/control/batch");
    expect(r.line).toContain("from V19 Batch were not answered");
  });
});

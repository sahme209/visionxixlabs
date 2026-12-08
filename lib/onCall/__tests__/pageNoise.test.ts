import { describe, expect, it } from "vitest";
import { incidentSource, isNoisy, pageNoiseReport, type NoisePageInput } from "../pageNoise";

const t0 = new Date("2026-12-01T10:00:00Z");
const min = (m: number) => new Date(t0.getTime() + m * 60_000);
const page = (incidentId: string, o: Partial<NoisePageInput> = {}): NoisePageInput => ({ incidentId, status: "resolved", stepIndex: 0, triggeredAt: t0, acknowledgedAt: null, title: "x", ...o });

describe("on-call alert noise", () => {
  it("reads the source from the incident id", () => {
    expect(incidentSource("grdinc_abc")).toBe("production_guard");
    expect(incidentSource("depinc_abc")).toBe("failed_deployment");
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
});

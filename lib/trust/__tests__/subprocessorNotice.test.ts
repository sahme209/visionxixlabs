// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  SUBPROCESSOR_CHANGES,
  SUBPROCESSOR_NOTICE_DAYS,
  subprocessorChangeProblems,
  subprocessorCoverageProblems,
  subprocessorChangeTiming,
  subprocessorFeed,
  subprocessorObjectionDeadline,
  type SubprocessorChange,
} from "../documentLibrary";
import { DPA_SECTIONS } from "../dpaTemplate";

const added: SubprocessorChange = { id: "2026-12-10-added", date: "2026-12-10", kind: "added", subprocessors: ["Example Mail"], summary: "Example Mail sends transactional email.", inUseFrom: "2026-12-24" };

describe("subprocessor notice period", () => {
  it("the published change log keeps the DPA's notice promise", () => {
    expect(subprocessorChangeProblems()).toEqual([]);
  });

  it("announces every listed subprocessor exactly once, and only listed ones", () => {
    expect(subprocessorCoverageProblems()).toEqual([]);
    const first = SUBPROCESSOR_CHANGES.find((c) => c.kind === "published")!;
    expect(first.subprocessors).not.toContain("Amazon Web Services");
    expect(first.summary).toContain(`${first.subprocessors.length} subprocessors`);
    const list = [{ name: "Old Mail" }, { name: "Example Mail" }];
    const published: SubprocessorChange = { id: "p", date: "2026-12-03", kind: "published", subprocessors: ["Old Mail"], summary: "" };
    expect(subprocessorCoverageProblems([added, published], list)).toEqual([]);
    expect(subprocessorCoverageProblems([published], list)).toEqual(["Example Mail is on the subprocessor list but no change entry announces it"]);
    expect(subprocessorCoverageProblems([added, { ...published, subprocessors: ["Old Mail", "Example Mail"] }], list)).toEqual(["Example Mail is announced by 2 change entries"]);
    expect(subprocessorCoverageProblems([{ ...added, subprocessors: ["Ghost"] }, published], list)[0]).toBe("2026-12-10-added: Ghost is not on the subprocessor list");
  });

  it("matches the notice period the DPA states", () => {
    expect(JSON.stringify(DPA_SECTIONS)).toContain(`at least ${SUBPROCESSOR_NOTICE_DAYS} days before it processes Customer Personal Data`);
  });

  it("refuses an addition with too little notice or no start date, unless marked urgent", () => {
    expect(subprocessorChangeProblems([{ ...added, inUseFrom: "2026-12-23" }])[0]).toContain("less than 14 days");
    expect(subprocessorChangeProblems([{ ...added, inUseFrom: undefined }])[0]).toContain("needs an inUseFrom date");
    expect(subprocessorChangeProblems([{ ...added, inUseFrom: "2026-12-11", urgent: true }])).toEqual([]);
    expect(subprocessorChangeProblems([added])).toEqual([]);
  });

  it("tells the reader when the subprocessor starts and the last day to object", () => {
    expect(subprocessorObjectionDeadline(added)).toBe("2026-12-23");
    expect(subprocessorChangeTiming(added)).toBe("In use from 2026-12-24. Object by 2026-12-23 if you have data protection grounds.");
    expect(subprocessorChangeTiming({ ...added, urgent: true, inUseFrom: "2026-12-11" })).toContain("less than 14 days' notice because the change was urgent");
    expect(subprocessorChangeTiming(SUBPROCESSOR_CHANGES[SUBPROCESSOR_CHANGES.length - 1])).toBeNull();
  });

  it("puts the timing in the feed entry too", () => {
    expect(subprocessorFeed("https://x.test", [added])).toContain("Object by 2026-12-23");
  });
});

describe("subprocessor notice in profile.json", () => {
  it("states the notice period and every change with its dates", async () => {
    const { trustProfile } = await import("../trustProfile");
    const notice = trustProfile("https://visionxixlabs.com").subprocessorChangeNotice;
    expect(notice.noticeDays).toBe(SUBPROCESSOR_NOTICE_DAYS);
    expect(notice.terms).toBe("https://visionxixlabs.com/trust/dpa#subprocessors");
    expect(notice.changes).toHaveLength(SUBPROCESSOR_CHANGES.length);
    expect(notice.changes[notice.changes.length - 1]).toMatchObject({ kind: "published", inUseFrom: null, objectBy: null, urgent: false });
  });
});

describe("subprocessors announced but not yet in use", () => {
  it("lists only additions that start after today, soonest first", async () => {
    const { upcomingSubprocessorAdditions } = await import("../documentLibrary");
    const later: SubprocessorChange = { ...added, id: "later", inUseFrom: "2027-01-10", subprocessors: ["Later Co"] };
    expect(upcomingSubprocessorAdditions("2026-12-20", [later, added]).map((c) => c.id)).toEqual(["2026-12-10-added", "later"]);
    expect(upcomingSubprocessorAdditions("2026-12-24", [later, added]).map((c) => c.id)).toEqual(["later"]);
    expect(upcomingSubprocessorAdditions("2026-12-20", SUBPROCESSOR_CHANGES.filter((c) => c.kind !== "added"))).toEqual([]);
  });

  it("says plainly when nothing is pending", async () => {
    const { render, screen } = await import("@testing-library/react");
    const { createElement } = await import("react");
    const { UpcomingSubprocessors } = await import("@/app/(marketing)/trust/TrustOverview");
    render(createElement(UpcomingSubprocessors, { today: "2026-12-21" }));
    expect(screen.getByText(/None right now/)).toBeTruthy();
  });

  it("lists AWS as announced but not yet in use until 2026-12-21", async () => {
    const { render, screen } = await import("@testing-library/react");
    const { createElement } = await import("react");
    const { UpcomingSubprocessors } = await import("@/app/(marketing)/trust/TrustOverview");
    const { subprocessorInUse } = await import("../documentLibrary");
    expect(subprocessorInUse("Amazon Web Services", new Date("2026-12-20T23:59:59Z"))).toBe(false);
    expect(subprocessorInUse("Amazon Web Services", new Date("2026-12-21T00:00:00Z"))).toBe(true);
    expect(subprocessorInUse("Vercel", new Date("2026-12-07T00:00:00Z"))).toBe(true);
    render(createElement(UpcomingSubprocessors, { today: "2026-12-07" }));
    expect(screen.getAllByText(/Amazon Web Services/).length).toBeGreaterThan(0);
  });
});

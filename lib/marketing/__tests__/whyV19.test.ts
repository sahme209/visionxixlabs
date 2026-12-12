import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WHY_CLAIM, WHY_GROUPS, WHY_LEAD, WHY_STANDING_LABEL } from "../whyV19";

const OVERCLAIM = /\b(SOC ?2 (Type I{1,2} )?(compliant|certified|report available)|ISO 27001 certified|audited by|we are compliant|guaranteed uptime|99\.\d+%|makes you compliant|best[- ]in[- ]class|only (tool|product|platform) (that|in))\b/i;

function resolveRouteDir(root: string, path: string): string | null {
  let dir = root;
  for (const seg of path.split("/").filter(Boolean)) {
    if (existsSync(`${dir}/${seg}`)) { dir = `${dir}/${seg}`; continue; }
    const dynamic = existsSync(dir) ? readdirSync(dir).find((d) => /^\[[^.].*\]$/.test(d)) : undefined;
    if (!dynamic) return null;
    dir = `${dir}/${dynamic}`;
  }
  return dir;
}

const questions = WHY_GROUPS.flatMap((g) => g.questions);

describe("Why V19 page data", () => {
  it("states one claim and a lead without overclaiming", () => {
    expect(WHY_CLAIM).toMatch(/nobody approved/);
    for (const text of [WHY_CLAIM, WHY_LEAD, ...questions.flatMap((q) => [q.q, q.a])]) expect(text).not.toMatch(OVERCLAIM);
  });

  it("has unique question ids and every group answers something", () => {
    expect(new Set(questions.map((q) => q.id)).size).toBe(questions.length);
    for (const g of WHY_GROUPS) expect(g.questions.length).toBeGreaterThan(0);
    for (const q of questions) expect(WHY_STANDING_LABEL[q.standing]).toBeTruthy();
  });

  it("is honest about gaps: some answers are partial and some are not yet", () => {
    expect(questions.some((q) => q.standing === "not_yet")).toBe(true);
    expect(questions.some((q) => q.standing === "partly")).toBe(true);
    // Third-party assurance stays a gap until a report really exists; outage handling is partial
    // because the GitHub App protection-rule path still waits on GitHub's own 30-day limit.
    expect(questions.find((q) => q.id === "why-trust")?.standing).toBe("not_yet");
    expect(questions.find((q) => q.id === "why-down")?.standing).toBe("partly");
    expect(questions.find((q) => q.id === "why-down")?.a).toMatch(/30 days/);
    expect(questions.find((q) => q.id === "why-go-away")?.a).toMatch(/no escrow agent is signed/);
    // Data and self-hosting stay partial until a region choice, an audit and a real customer installation exist.
    expect(questions.find((q) => q.id === "why-data")?.standing).toBe("partly");
    expect(questions.find((q) => q.id === "why-data")?.a).toMatch(/None of this is audited/);
    expect(questions.find((q) => q.id === "why-self-host")?.standing).toBe("partly");
    expect(questions.find((q) => q.id === "why-self-host")?.a).toMatch(/No customer runs it yet/);
    expect(questions.find((q) => q.id === "why-trust")?.a).toMatch(/no SOC 2 report and no third-party penetration test/);
  });

  it("points every proof link at a page that exists, and every anchor at an id on it", () => {
    for (const q of questions) {
      if (!q.proof) continue;
      const [path, hash] = q.proof.href.split("#");
      const route = ["app", "app/(marketing)"].map((root) => resolveRouteDir(root, path)).find((dir) => dir && existsSync(`${dir}/page.tsx`));
      expect(route, `no page for ${path}`).toBeTruthy();
      if (hash && route) expect(readFileSync(`${route}/page.tsx`, "utf8"), `missing #${hash} on ${path}`).toMatch(new RegExp(`id(=|: )["\`{][^"\`]*${hash}`));
    }
  });
});

describe("Why ladder", () => {
  it("numbers every question in order and links each to the next", async () => {
    const { whyLadder } = await import("../whyV19");
    const ladder = whyLadder();
    expect(ladder.map((s) => s.id)).toEqual(questions.map((q) => q.id));
    ladder.forEach((s, i) => {
      expect(s.step).toBe(i + 1);
      expect(s.next?.id ?? null).toBe(ladder[i + 1]?.id ?? null);
    });
  });

  it("lists gaps weakest first and counts add up", async () => {
    const { whyGaps, whyStandingCounts } = await import("../whyV19");
    const gaps = whyGaps();
    expect(gaps[0]?.standing).toBe("not_yet");
    expect(gaps.every((g) => g.standing !== "holds")).toBe(true);
    const c = whyStandingCounts();
    expect(c.holds + c.partly + c.not_yet).toBe(questions.length);
    expect(gaps.length).toBe(c.partly + c.not_yet);
  });
});

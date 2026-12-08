import { describe, expect, it } from "vitest";
import { CommitInfoCache, commitTitle, MISS_TTL_MS, planLookups } from "../hostingCommitInfo";

const sha = (c: string) => c.repeat(40);

describe("commitTitle", () => {
  it("keeps only the first non-empty line, collapsed and cut", () => {
    expect(commitTitle("\n  Fix   login redirect  \n\nLonger body here")).toBe("Fix login redirect");
    expect(commitTitle("x".repeat(120))).toBe(`${"x".repeat(99)}…`);
    expect(commitTitle("")).toBe("");
  });
});

describe("CommitInfoCache", () => {
  it("remembers titles for good and misses for ten minutes", () => {
    const c = new CommitInfoCache(2);
    c.set("Acme/Web", sha("a"), { title: "A", author: "dana" }, 0);
    expect(c.get("acme/web", sha("a"), 10 ** 12)).toEqual({ title: "A", author: "dana" });
    c.set("acme/web", sha("b"), null, 0);
    expect(c.get("acme/web", sha("b"), MISS_TTL_MS - 1)).toBeNull();
    expect(c.get("acme/web", sha("b"), MISS_TTL_MS + 1)).toBeUndefined();
    c.set("acme/web", sha("c"), { title: "C", author: null }, 0);
    c.set("acme/web", sha("d"), { title: "D", author: null }, 0);
    expect(c.get("acme/web", sha("a"), 0)).toBeUndefined();
  });
});

describe("planLookups", () => {
  it("lists the busiest branches first, then single commits still missing, within limits", () => {
    const missing = [
      ...["1", "2", "3"].map((x) => ({ repo: "acme/web", sha: sha(x), branch: "main" })),
      { repo: "acme/web", sha: sha("4"), branch: "feature/a" },
      { repo: "acme/web", sha: sha("5"), branch: "feature/b" },
      { repo: "acme/web", sha: sha("6"), branch: "feature/c" },
      { repo: "acme/web", sha: "not-a-sha", branch: "main" },
      { repo: "acme/web", sha: sha("7"), branch: null },
    ];
    const plan = planLookups(missing);
    expect(plan.branches).toEqual([{ repo: "acme/web", branch: "main" }, { repo: "acme/web", branch: "feature/a" }, { repo: "acme/web", branch: "feature/b" }]);
    expect(plan.singles((_, s) => s !== sha("6") && s !== sha("7")).map((m) => m.sha)).toEqual([sha("6"), sha("7")]);
    const many = Array.from({ length: 12 }, (_, i) => ({ repo: "acme/web", sha: i.toString(16).repeat(40), branch: null }));
    expect(planLookups(many).singles(() => false)).toHaveLength(8);
  });
});

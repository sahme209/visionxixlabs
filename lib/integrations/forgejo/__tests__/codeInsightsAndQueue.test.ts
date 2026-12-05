import { describe, expect, it } from "vitest";
import { buildCodeQueue, classifyPull, type QueueInput } from "../codeQueue";
import { findFiles, scorePath } from "../fileFinder";
import { firstReviewTime, formatHours, pullInsights, sizeBand, type InsightPull } from "../pullInsights";
import { buildChangeRecord, type ChangeEvidenceInput } from "../changeEvidence";
import { changeRecordSigner, verifyChangeRecord } from "../changeRecordSigning";
import { MERGE_CHECK_CONTEXT } from "../mergeCheck";

const NOW = new Date("2026-12-05T12:00:00Z");
const input = (over: Partial<QueueInput["pull"]> = {}, statuses: QueueInput["statuses"] = [], pendingApprovals = 0): QueueInput => ({
  repository: { owner: "acme", name: "api" },
  pull: { number: 1, title: "Fix", draft: false, headSha: "a".repeat(40), updatedAt: "2026-12-05T10:00:00Z", authorLogin: "lee", baseRef: "main", additions: 10, deletions: 2, ...over },
  statuses,
  pendingApprovals,
});
const v19 = (state: string, description = "") => ({ context: MERGE_CHECK_CONTEXT, state, description });
const ci = (state: string) => ({ context: "ci/test", state, description: "" });

describe("classifyPull", () => {
  it("puts drafts in Drafts whatever their checks say", () => {
    expect(classifyPull(input({ draft: true }, [v19("success")]), NOW).bucket).toBe("draft");
  });
  it("is ready only when V19's check and every other check passed", () => {
    expect(classifyPull(input({}, [v19("success", "Meets V19 rules for production."), ci("success")]), NOW)).toMatchObject({ bucket: "ready", reason: "Meets V19 rules for production." });
    expect(classifyPull(input({}, [v19("success"), ci("pending")]), NOW).bucket).toBe("waiting");
  });
  it("reports failing checks before anything else, naming the first", () => {
    const item = classifyPull(input({}, [v19("success"), ci("failure"), { context: "lint", state: "error", description: "" }]), NOW);
    expect(item).toMatchObject({ bucket: "checks_failing", reason: "ci/test and 1 more failed" });
  });
  it("shows a waiting V19 approval ahead of a blocking rule", () => {
    expect(classifyPull(input({}, [v19("failure", "production: needs approval")], 2), NOW)).toMatchObject({ bucket: "needs_approval", reason: "2 V19 approval requests waiting" });
    expect(classifyPull(input({}, [v19("failure", "production: needs approval")]), NOW)).toMatchObject({ bucket: "blocked", reason: "production: needs approval" });
  });
  it("marks quiet pull requests stale after 7 days, and says when V19 hasn't checked or the server didn't answer", () => {
    expect(classifyPull(input({ updatedAt: "2026-11-25T12:00:00Z" }, [v19("pending")]), NOW)).toMatchObject({ bucket: "stale", quietDays: 10 });
    expect(classifyPull(input({}, []), NOW).reason).toBe("V19 hasn't checked this commit yet");
    expect(classifyPull(input({}, null), NOW).reason).toBe("The server didn't return checks");
  });
});

describe("buildCodeQueue", () => {
  it("groups in the fixed order and puts the quietest first inside a group", () => {
    const queue = buildCodeQueue([
      input({ number: 1, updatedAt: "2026-12-05T10:00:00Z" }, [v19("success")]),
      input({ number: 2, updatedAt: "2026-12-01T10:00:00Z" }, [v19("success")]),
      input({ number: 3, draft: true }),
    ], NOW);
    expect(queue.total).toBe(3);
    expect(queue.buckets.map((bucket) => bucket.id)).toEqual(["ready", "checks_failing", "needs_approval", "blocked", "stale", "waiting", "draft"]);
    expect(queue.buckets[0].items.map((item) => item.pull.number)).toEqual([2, 1]);
    expect(queue.buckets[6].items.map((item) => item.pull.number)).toEqual([3]);
  });
});

describe("fileFinder", () => {
  const paths = ["src/routes/service.ts", "src/routes/index.ts", "docs/services.md", "README.md", "lib/retry/charge.ts"];
  it("needs the letters in order", () => {
    expect(scorePath("zz", "src/routes/service.ts")).toBeNull();
    expect(scorePath("rtsvc", "src/routes/service.ts")?.positions).toHaveLength(5);
  });
  it("ranks a file-name match above a scattered path match", () => {
    expect(findFiles("service", paths)[0].path).toBe("src/routes/service.ts");
    expect(findFiles("readme", paths)[0].path).toBe("README.md");
    expect(findFiles("chrg", paths).map((match) => match.path)).toEqual(["lib/retry/charge.ts"]);
  });
  it("returns everything up to the limit for an empty query", () => {
    expect(findFiles("", paths, 3)).toHaveLength(3);
  });
});

describe("pullInsights", () => {
  const pull = (number: number, over: Partial<InsightPull>): InsightPull => ({ number, title: `PR ${number}`, state: "merged", draft: false, createdAt: "2026-12-01T00:00:00Z", mergedAt: "2026-12-01T10:00:00Z", additions: 10, deletions: 0, authorLogin: "lee", ...over });
  it("counts merges in the window, medians, sizes, open ages and the oldest open", () => {
    const result = pullInsights({
      pulls: [
        pull(1, {}),
        pull(2, { mergedAt: "2026-12-02T06:00:00Z", additions: 300, authorLogin: "dana" }),
        pull(3, { mergedAt: "2026-10-01T00:00:00Z", createdAt: "2026-09-30T00:00:00Z" }),
        pull(4, { state: "merged", additions: null, deletions: null, mergedAt: "2026-12-04T00:00:00Z", createdAt: "2026-12-03T00:00:00Z" }),
        pull(5, { state: "open", mergedAt: null, createdAt: "2026-11-01T00:00:00Z" }),
        pull(6, { state: "open", mergedAt: null, createdAt: "2026-12-05T06:00:00Z" }),
        pull(7, { state: "closed", mergedAt: null }),
      ],
      firstReviewAt: new Map([[1, "2026-12-01T02:00:00Z"], [2, null]]),
      now: NOW,
    });
    expect(result.merged).toBe(3);
    expect(result.medianHoursToMerge).toBe(24);
    expect(result.sizes).toEqual({ S: 1, M: 1, L: 0, XL: 0 });
    expect(result.sizeUnknown).toBe(1);
    expect(result.medianHoursToFirstReview).toBe(2);
    expect(result.reviewedBeforeMerge).toEqual({ reviewed: 1, sampled: 2 });
    expect(result.open).toBe(2);
    expect(result.openAges.map((row) => row.count)).toEqual([1, 0, 0, 1]);
    expect(result.oldestOpen).toEqual({ number: 5, title: "PR 5", days: 34 });
    expect(result.topAuthors[0]).toEqual({ login: "lee", merged: 2 });
    expect(result.weekly).toHaveLength(8);
    expect(result.weekly.reduce((sum, row) => sum + row.merged, 0)).toBe(3);
  });
  it("formats durations and size bands", () => {
    expect(formatHours(null)).toBe("—");
    expect(formatHours(0.25)).toBe("15 min");
    expect(formatHours(5.55)).toBe("5.6 h");
    expect(formatHours(72)).toBe("3 days");
    expect(sizeBand(1000, 1)).toBe("XL");
    expect(sizeBand(null, 1)).toBeNull();
  });
  it("takes the first review by someone other than the author", () => {
    expect(firstReviewTime([
      { login: "LEE", submittedAt: "2026-12-01T01:00:00Z", state: "COMMENT" },
      { login: "dana", submittedAt: "2026-12-01T05:00:00Z", state: "APPROVED" },
      { login: "sam", submittedAt: "2026-12-01T03:00:00Z", state: "REQUEST_CHANGES" },
      { login: "kim", submittedAt: null, state: "PENDING" },
    ], "lee")).toBe("2026-12-01T03:00:00Z");
  });
});

describe("buildChangeRecord", () => {
  const evidence = (over: Partial<ChangeEvidenceInput> = {}): ChangeEvidenceInput => ({
    server: "https://code.example.com",
    repository: { owner: "acme", name: "api" },
    pull: { number: 7, title: "Cap | retries", body: "Why", state: "open", draft: false, authorLogin: "lee", baseRef: "main", headRef: "fix", headSha: "b".repeat(40), createdAt: "2026-12-01T00:00:00Z", mergedAt: null, mergedBy: null, additions: 5, deletions: 1, changedFiles: 1, htmlUrl: "https://code.example.com/acme/api/pulls/7" },
    commits: [{ sha: "b".repeat(40), message: "Cap retries\n\nbody", authorName: "Lee", date: "2026-12-01T00:00:00Z" }],
    files: [{ path: "lib/pay.ts", status: "modified", additions: 5, deletions: 1 }],
    reviews: [
      { login: "dana", state: "APPROVED", commitId: "b".repeat(40), submittedAt: "2026-12-01T01:00:00Z", stale: false },
      { login: "sam", state: "APPROVED", commitId: "c".repeat(40), submittedAt: "2026-11-30T01:00:00Z", stale: false },
      { login: "kim", state: "PENDING", commitId: null, submittedAt: null, stale: false },
    ],
    statuses: [{ context: "ci/test", state: "success", description: "ok" }],
    environments: ["production"],
    verdict: { state: "success", description: "Meets V19 rules for production.", reasons: [], environments: ["production"], approvedIn: "v19" },
    codeOwners: { fileFound: true, complete: true, files: [{ path: "lib/pay.ts", owners: ["@payments"] }] },
    risk: { level: "medium", score: 4, findings: [{ flag: "payments", text: "Touches payments", where: ["lib/pay.ts"], weight: 4 }], fileFlags: {}, totals: { additions: 5, deletions: 1, files: 1 } } as never,
    approvals: [{ environment: "production", status: "approved", requestedBy: "Lee", approvals: [{ name: "Dana", note: "Looked at the cap" }], requiredApprovals: 1, createdAt: "2026-12-01T02:00:00Z" }],
    activity: [{ at: "2026-12-01T03:00:00Z", kind: "forgejo.pull_merged", summary: "Merged", actor: "Dana" }, { at: "2026-12-01T02:30:00Z", kind: "forgejo.pull_comment", summary: "Commented", actor: null }],
    generatedAt: new Date("2026-12-05T12:00:00Z"),
    generatedBy: "Sam",
    ...over,
  });
  it("records reviews against the head commit, owners, approvals and a digest of the JSON", () => {
    const record = buildChangeRecord(evidence());
    const body = JSON.parse(record.json);
    expect(body.kind).toBe("v19.change_record");
    expect(body.reviews).toEqual([
      expect.objectContaining({ reviewer: "dana", decision: "approved", atHead: true }),
      expect.objectContaining({ reviewer: "sam", decision: "approved", atHead: false }),
    ]);
    expect(body.files[0].owners).toEqual(["@payments"]);
    expect(body.mergeCheck).toMatchObject({ state: "success", approvedIn: "v19" });
    expect(body.activity.map((row: { kind: string }) => row.kind)).toEqual(["forgejo.pull_comment", "forgejo.pull_merged"]);
    expect(record.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(record.fileName).toBe("change-record-acme-api-pr7-bbbbbbb");
    expect(buildChangeRecord(evidence()).digest).toBe(record.digest);
    expect(buildChangeRecord(evidence({ generatedBy: "Kim" })).digest).not.toBe(record.digest);
  });
  it("renders Markdown that escapes table pipes and states the digest", () => {
    const { markdown, digest } = buildChangeRecord(evidence());
    expect(markdown).toContain("# Change record: acme/api#7");
    expect(markdown).toContain("**Cap \\| retries**");
    expect(markdown).toContain("| sam | approved | no (ccccccc) |");
    expect(markdown).toContain("Dana: “Looked at the cap”");
    expect(markdown).toContain("Touches payments — `lib/pay.ts`");
    expect(markdown).toContain("The required approval was given in V19.");
    expect(markdown).toContain(digest);
  });
  it("says when an open pull request couldn't be evaluated", () => {
    expect(JSON.parse(buildChangeRecord(evidence({ verdict: null })).json).mergeCheck.state).toBe("not_evaluated");
  });
  it("records separation of duties: who wrote it, whose approvals counted and whose didn't", () => {
    const record = buildChangeRecord(evidence({ contributors: { complete: true, logins: ["lee", "dana"] }, pull: { ...evidence().pull, mergedBy: "Dana", mergedAt: "2026-12-02T00:00:00Z" } }));
    const duties = JSON.parse(record.json).separationOfDuties;
    expect(duties).toMatchObject({ author: "lee", writers: ["dana", "lee"], writersComplete: true, independentApprovers: [], ignoredApprovals: ["dana"], v19Approvers: ["Dana"], mergedBy: "Dana", mergedByWriter: true, met: true });
    expect(record.markdown).toContain("## Separation of duties");
    expect(record.markdown).toContain("| Approvals that didn't count | dana (wrote or committed part of the change) |");
    expect(record.markdown).toContain("| Merged by | Dana (also wrote or committed part of it) |");
    const unread = JSON.parse(buildChangeRecord(evidence({ approvals: [] })).json).separationOfDuties;
    expect(unread).toMatchObject({ writers: null, independentApprovers: ["dana"], met: true });
    const incomplete = JSON.parse(buildChangeRecord(evidence({ contributors: { complete: false, logins: [] } })).json).separationOfDuties;
    expect(incomplete.met).toBe(false);
  });
  it("is unsigned without a key, and signed over the exact JSON with one", () => {
    expect(buildChangeRecord(evidence()).signature).toBeNull();
    expect(buildChangeRecord(evidence()).markdown).toContain("Not signed");
    const signer = changeRecordSigner("s".repeat(40))!;
    const record = buildChangeRecord(evidence(), signer);
    expect(record.signature).toMatchObject({ alg: "Ed25519", keyId: signer.keyId, publicKey: signer.publicKey });
    expect(verifyChangeRecord(record.json, record.signature!, signer.publicKey)).toBe("valid");
    expect(verifyChangeRecord(record.json.replace("Cap", "Cut"), record.signature!, signer.publicKey)).toBe("invalid");
    expect(record.markdown).toContain(`key \`${signer.keyId}\``);
  });
});

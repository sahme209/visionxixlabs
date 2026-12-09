import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isWorkflowPath, reviewWorkflows, workflowFacts } from "../workflowReviewKernel";

const CI = `name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
      - run: npm test
`;

const one = (before: string | null, after: string | null, tags: string[] = []) => reviewWorkflows({ files: [{ path: ".github/workflows/ci.yml", before, after }], tags })!;

describe("workflow change review", () => {
  it("only reads files under .github/workflows", () => {
    expect(isWorkflowPath(".github/workflows/ci.yml")).toBe(true);
    expect(isWorkflowPath(".github/workflows/deploy.yaml")).toBe(true);
    expect(isWorkflowPath(".github/actions/x/action.yml")).toBe(false);
    expect(isWorkflowPath("docs/.github/workflows/ci.yml")).toBe(false);
  });

  it("is routine when nothing it watches changes, and never says safe", () => {
    const r = one(CI, CI.replace("npm test", "npm run test:ci"));
    expect(r.verdict).toBe("routine");
    expect(r.findings).toEqual([]);
    expect(r.sentence).toContain("Nothing unusual found");
    expect(r.sentence.toLowerCase()).not.toContain("safe");
  });

  it("flags a job that gains write scopes and cloud credentials, but not ones it already had", () => {
    const after = CI.replace("    runs-on: ubuntu-latest\n", "    runs-on: ubuntu-latest\n    permissions:\n      contents: write\n      id-token: write\n      packages: write\n");
    const r = one(CI, after);
    expect(r.verdict).toBe("look");
    expect(r.findings.map((f) => f.rule).sort()).toEqual(["id-token", "write-scope"]);
    expect(r.gained).toEqual(["test: id-token", "test: contents", "test: packages"]);
    expect(one(after, after).findings).toEqual([]);
  });

  it("flags write-all and dropped limits", () => {
    expect(one(CI, CI.replace("  contents: read", "  write-all").replace("permissions:\n  write-all", "permissions: write-all")).findings.map((f) => f.rule)).toContain("write-all");
    const dropped = one(CI, CI.replace("permissions:\n  contents: read\n", ""));
    expect(dropped.findings.map((f) => f.rule)).toEqual(["permissions-dropped"]);
  });

  it("stops a pull_request_target workflow that checks out the pull request's code", () => {
    const pwn = `on: pull_request_target
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
        with:
          ref: \${{ github.event.pull_request.head.sha }}
      - run: npm install && npm test
`;
    const r = one(CI, pwn);
    expect(r.verdict).toBe("stop");
    expect(r.findings[0].rule).toBe("untrusted-checkout");
    expect(r.findings.map((f) => f.rule)).toContain("risky-trigger");
    expect(r.sentence).toContain("The policy says stop");
    // The same file under a plain pull_request trigger is not that risk.
    expect(one(CI, pwn.replace("pull_request_target", "pull_request")).findings.map((f) => f.rule)).not.toContain("untrusted-checkout");
    // Policy can soften it.
    expect(one(CI, pwn, ["wf-warn:untrusted-checkout"]).verdict).toBe("look");
  });

  it("finds untrusted text pasted into a script, including github-script", () => {
    const after = CI.replace("      - run: npm test", "      - run: echo \"${{ github.event.pull_request.title }}\"\n      - uses: actions/github-script@60a0d83039c74a4aee543508d2ffcb1c3799cdea\n        with:\n          script: console.log('${{ github.head_ref }}')");
    const r = one(CI, after);
    const inj = r.findings.filter((f) => f.rule === "script-injection").map((f) => f.why);
    expect(inj).toHaveLength(2);
    expect(inj.join(" ")).toContain("github.event.pull_request.title");
    expect(inj.join(" ")).toContain("github.head_ref");
    // An env var pass-through is the safe pattern and is not flagged.
    expect(one(CI, CI.replace("      - run: npm test", "      - env:\n          TITLE: ${{ github.event.pull_request.title }}\n        run: echo \"$TITLE\"")).findings).toEqual([]);
  });

  it("flags new unpinned actions, new secrets, secrets: inherit and self-hosted pull request jobs", () => {
    const after = CI.replace("      - run: npm test", "      - uses: some/action@v2\n      - run: deploy --key ${{ secrets.DEPLOY_KEY }} --t ${{ secrets.GITHUB_TOKEN }}")
      .replace("runs-on: ubuntu-latest", "runs-on: [self-hosted, linux]")
      + "  call:\n    uses: org/shared/.github/workflows/release.yml@main\n    secrets: inherit\n";
    const r = one(CI, after);
    const rules = r.findings.map((f) => f.rule);
    expect(rules).toEqual(expect.arrayContaining(["unpinned-action", "new-secret", "secrets-inherit", "self-hosted-pr"]));
    expect(r.newSecrets).toEqual(["DEPLOY_KEY"]);
    expect(r.findings.filter((f) => f.rule === "unpinned-action").map((f) => f.why).join(" ")).toContain("some/action@v2");
    expect(one(CI, after, ["wf-off:unpinned-action"]).findings.map((f) => f.rule)).not.toContain("unpinned-action");
    expect(one(CI, after, ["wf-off:unpinned-action"]).policy.off).toEqual(["unpinned-action"]);
  });

  it("treats a new workflow as all new, a removed one as read with a note, and unparseable text as not checked", () => {
    const added = one(null, CI.replace("contents: read", "contents: write"));
    expect(added.files[0].change).toBe("added");
    expect(added.findings.map((f) => f.rule)).toContain("write-scope");
    const removed = one(CI, null);
    expect(removed.files[0]).toMatchObject({ change: "removed", state: "read", note: "The change removes this workflow." });
    expect(removed.verdict).toBe("routine");
    const broken = one(CI, "jobs: [unterminated");
    expect(broken.verdict).toBe("not_checked");
    const unreadable = reviewWorkflows({ files: [{ path: ".github/workflows/a.yml", before: null, after: null, unreadable: "GitHub did not answer in time for this file." }] })!;
    expect(unreadable.verdict).toBe("not_checked");
    expect(reviewWorkflows({ files: [] })).toBeNull();
  });

  it("reads every workflow in this repository without error", () => {
    const dir = join(process.cwd(), ".github/workflows");
    const names = readdirSync(dir).filter((n) => isWorkflowPath(`.github/workflows/${n}`));
    expect(names.length).toBeGreaterThan(3);
    for (const n of names) {
      const facts = workflowFacts(readFileSync(join(dir, n), "utf8"));
      expect("note" in facts ? `${n}: ${facts.note}` : "ok").toBe("ok");
    }
    // A change that only adds these files reads them all.
    const r = reviewWorkflows({ files: names.map((n) => ({ path: `.github/workflows/${n}`, before: null, after: readFileSync(join(dir, n), "utf8") })) })!;
    expect(r.files.every((f) => f.state === "read")).toBe(true);
  });
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isPlaceholderSecret, matchSecret, SECRET_KINDS } from "../secretPatterns";
import {
  addedLinesFromDiff, openSecretFindings, parseAllowRequest, scanCommitDiff, secretPlace, secretRuleFromTags,
  UNREADABLE_SECRETS, withSecretRuleTag, type SecretEvidence, type SecretFinding,
} from "../secretRule";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { evaluatePull } from "../forgejoMergeCheckClient";
import { assessPullRisk } from "../pullRisk";

// Built from parts so no credential-shaped string sits in this file (the repository's own secret scan reads it).
const join = (...parts: string[]) => parts.join("");
const GH = join("ghp", "_", "A1b2".repeat(9));
const AWS = join("AKIA", "Q7W2E4R6T8Y1U3I5");
const STRIPE = join("sk", "_live_", "Zx9Yw8Vu7Ts6Rq5Po4Nm");
const SLACK = join("xox", "b-", "1234-5678-abcdQWERzxcv");
const OPENAI = join("sk-proj-", "Ab12Cd34Ef56Gh78Ij90", "T3Blbk", "FJ", "Kl12Mn34Op56Qr78St90");
const HEAD = "b".repeat(40);
const C1 = "1".repeat(40);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function diffOf(path: string, ...lines: string[]): string {
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,${lines.length + 1} @@\n keep\n${lines.map((line) => `+${line}`).join("\n")}\n`;
}

function rule(extra: Partial<MergeCheckRule> = {}): MergeCheckRule {
  return { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], ...extra };
}

function input(extra: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Retry charges", body: "", labels: [],
    reviews: [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }], statuses: [], rules: [rule()],
    contributors: { complete: true, logins: ["dana"] },
    ...extra,
  };
}

function finding(extra: Partial<SecretFinding> = {}): SecretFinding {
  return { kind: "github_token", path: "src/config.ts", line: 4, commit: C1, fingerprint: "a".repeat(16), ...extra };
}

describe("credential patterns", () => {
  it("recognises provider formats and names them", () => {
    expect(matchSecret(`const t = "${GH}";`)).toMatchObject({ kind: "github_token", label: "GitHub token", value: GH });
    expect(matchSecret(`aws_access_key_id = ${AWS}`)?.kind).toBe("aws_access_key");
    expect(matchSecret(`STRIPE=${STRIPE}`)?.kind).toBe("stripe_live_key");
    expect(matchSecret(`token: ${SLACK}`)?.kind).toBe("slack_token");
    expect(matchSecret(`OPENAI_API_KEY=${OPENAI}`)?.kind).toBe("openai_key");
    expect(matchSecret(join("-----BEGIN ", "RSA PRIVATE KEY-----"))?.kind).toBe("private_key");
  });

  it("skips documentation samples, placeholders and ordinary text", () => {
    expect(matchSecret(join("key = ", "AKIA", "IOSFODNN7EXAMPLE"))).toBeNull();
    expect(matchSecret(join("ghp", "_", "x".repeat(36)))).toBeNull();
    expect(matchSecret("const password = process.env.DB_PASSWORD;")).toBeNull();
    expect(matchSecret(join("-----BEGIN ", "PUBLIC KEY-----"))).toBeNull();
    expect(isPlaceholderSecret("your_token_here")).toBe(true);
  });

  it("every pattern captures the credential itself", () => {
    for (const entry of SECRET_KINDS) expect(entry.test.source).toContain("(");
  });

  it("the risk check still flags a password in code without blocking on it", () => {
    const risk = assessPullRisk({ files: [{ path: "a.ts", status: "modified", additions: 1, deletions: 0 }], addedLines: [{ path: "a.ts", line: 1, text: 'const password = "hunter2hunter2hunter2";' }] });
    expect(risk.findings[0]?.text).toContain("password in code");
    expect(matchSecret('const password = "hunter2hunter2hunter2";')).toBeNull();
  });
});

describe("reading a commit's diff", () => {
  it("lists every added line with its new line number, across files", () => {
    const text = `${diffOf("a.ts", "one", "two")}diff --git a/b.ts b/b.ts\nnew file mode 100644\n--- /dev/null\n+++ b/b.ts\n@@ -0,0 +1,2 @@\n+++ looks like a header\n+three\n`;
    expect(addedLinesFromDiff(text)).toEqual([
      { path: "a.ts", line: 2, text: "one" },
      { path: "a.ts", line: 3, text: "two" },
      { path: "b.ts", line: 1, text: "++ looks like a header" },
      { path: "b.ts", line: 2, text: "three" },
    ]);
  });

  it("leaves deleted files and binary files out", () => {
    const text = "diff --git a/gone.ts b/gone.ts\ndeleted file mode 100644\n--- a/gone.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\ndiff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n";
    expect(addedLinesFromDiff(text)).toEqual([]);
  });

  it("finds credentials with place and fingerprint, never the value", () => {
    const found = scanCommitDiff(diffOf("src/config.ts", `const t = "${GH}";`, "ok"), C1, hash);
    expect(found).toEqual([{ kind: "github_token", path: "src/config.ts", line: 2, commit: C1, fingerprint: hash(`github_token:${GH}`).slice(0, 16) }]);
    expect(JSON.stringify(found)).not.toContain(GH);
    // The same key in two files is one credential.
    const again = scanCommitDiff(diffOf("other.ts", GH), C1, hash);
    expect(again[0]!.fingerprint).toBe(found[0]!.fingerprint);
  });

  it("tells private keys apart by their file", () => {
    const header = join("-----BEGIN ", "OPENSSH PRIVATE KEY-----");
    const a = scanCommitDiff(diffOf("a/id", header), C1, hash);
    const b = scanCommitDiff(diffOf("b/id", header), C1, hash);
    expect(a[0]!.fingerprint).not.toBe(b[0]!.fingerprint);
  });
});

describe("tags, allowances and wording", () => {
  it("switches with one tag and keeps the others", () => {
    expect(secretRuleFromTags(["prod", "merge:secrets-block"])).toBe(true);
    expect(withSecretRuleTag(["prod"], true)).toEqual(["prod", "merge:secrets-block"]);
    expect(withSecretRuleTag(["prod", "merge:secrets-block"], false)).toEqual(["prod"]);
    expect(withSecretRuleTag(["merge:secrets-block"], true)).toEqual(["merge:secrets-block"]);
  });

  it("counts each credential once and skips allowed ones", () => {
    const evidence: SecretEvidence = { complete: true, findings: [finding(), finding({ commit: "2".repeat(40), line: 9 }), finding({ fingerprint: "b".repeat(16), allowed: { by: "Sam", reason: "test fixture", at: "2026-12-09T00:00:00.000Z" } })] };
    expect(openSecretFindings(evidence)).toEqual([finding()]);
    expect(secretPlace(finding())).toBe("GitHub token in src/config.ts:4 (commit 1111111)");
  });

  it("asks for a fingerprint and a 10–300 character reason", () => {
    expect(parseAllowRequest({ fingerprint: "A".repeat(16), reason: "  revoked   on Dec 9  " })).toEqual({ ok: true, fingerprint: "a".repeat(16), reason: "revoked on Dec 9" });
    expect(parseAllowRequest({ fingerprint: "zz", reason: "long enough reason" })).toEqual({ ok: false, error: "fingerprint_invalid" });
    expect(parseAllowRequest({ fingerprint: "a".repeat(16), reason: "short" })).toEqual({ ok: false, error: "reason_too_short" });
    expect(parseAllowRequest({ fingerprint: "a".repeat(16), reason: "x".repeat(301) })).toEqual({ ok: false, error: "reason_too_long" });
  });
});

describe("merge check", () => {
  const secretRule = rule({ blockSecrets: true });

  it("passes when no commit adds a credential, and ignores the rule's absence", () => {
    expect(decideMergeCheck(input({ rules: [secretRule], secrets: { complete: true, findings: [] } })).state).toBe("success");
    expect(decideMergeCheck(input({ secrets: UNREADABLE_SECRETS })).state).toBe("success");
  });

  it("fails with the place of each credential nobody allowed", () => {
    const verdict = decideMergeCheck(input({ rules: [secretRule], secrets: { complete: true, findings: [finding()] } }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toEqual(["secret_in_change"]);
    expect(verdict.secretsFound).toEqual(["GitHub token in src/config.ts:4 (commit 1111111)"]);
    expect(verdict.description).toContain("a commit adds a credential (GitHub token in src/config.ts:4");
  });

  it("passes once an owner or admin allowed it", () => {
    const allowed = finding({ allowed: { by: "Sam", reason: "fixture key, never valid", at: "2026-12-09T00:00:00.000Z" } });
    expect(decideMergeCheck(input({ rules: [secretRule], secrets: { complete: true, findings: [allowed] } })).state).toBe("success");
  });

  it("never passes when V19 couldn't read every commit", () => {
    for (const secrets of [UNREADABLE_SECRETS, null, undefined]) {
      expect(decideMergeCheck(input({ rules: [secretRule], secrets })).reasons).toEqual(["secrets_unverifiable"]);
    }
  });

  it("applies only to the branch its rule covers", () => {
    expect(decideMergeCheck(input({ targetBranch: "develop", rules: [secretRule], secrets: UNREADABLE_SECRETS })).reasons).not.toContain("secrets_unverifiable");
  });
});

describe("checklist and merge plan", () => {
  const secretRule = rule({ blockSecrets: true });
  const line = (secrets: SecretEvidence) => requirementsFor({ rules: [secretRule], verdict: decideMergeCheck(input({ rules: [secretRule], secrets })), environments: ["Production"] }).find((item) => item.label === "Secrets");

  it("shows one Secrets line in each state", () => {
    expect(line({ complete: true, findings: [] })).toEqual({ label: "Secrets", state: "ok", detail: "No commit adds a credential in a format V19 looks for" });
    expect(line({ complete: true, findings: [finding()] })?.detail).toContain("GitHub token in src/config.ts:4");
    expect(line(UNREADABLE_SECRETS)?.state).toBe("failed");
  });

  it("tells someone opening a pull request", () => {
    expect(mergePlanFor([secretRule], "main").secrets).toBe(true);
    expect(mergePlanFor([rule()], "main").secrets).toBe(false);
  });
});

describe("evaluatePull reads commits only when a rule blocks secrets", () => {
  const client = {
    listOpenPullRequests: async () => [],
    listReviews: async () => [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }],
    readStatuses: async () => [],
    postStatus: async () => undefined,
  };
  const pull = { number: 7, title: "Retry charges", body: "", headSha: HEAD, targetBranch: "main", authorLogin: "dana", labels: [] } as never;

  it("fails closed without a reader or when the reader throws, and never reads without the rule", async () => {
    expect((await evaluatePull(client as never, pull, [rule({ blockSecrets: true })])).verdict.reasons).toContain("secrets_unverifiable");
    expect((await evaluatePull(client as never, pull, [rule({ blockSecrets: true })], { secrets: async () => { throw new Error("down"); } })).verdict.reasons).toContain("secrets_unverifiable");
    let called = false;
    await evaluatePull(client as never, pull, [rule()], { secrets: async () => { called = true; return UNREADABLE_SECRETS; } });
    expect(called).toBe(false);
  });

  it("returns what it read for the pull request page", async () => {
    const evidence = { complete: true, findings: [finding()] };
    const result = await evaluatePull(client as never, pull, [rule({ blockSecrets: true })], { secrets: async () => evidence });
    expect(result.secrets).toEqual(evidence);
    expect(result.verdict.reasons).toEqual(["secret_in_change"]);
  });
});

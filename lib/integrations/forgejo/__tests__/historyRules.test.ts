import { describe, expect, it } from "vitest";
import { allowedMergeStyles, historyRefusal, historyVerdict, isLinear, restackStyle, signatureState, type HistoryCommit } from "../historyRules";

const sha = (c: string) => c.repeat(40);
const signed = (c: string, extra: Partial<HistoryCommit> = {}): HistoryCommit => ({ sha: sha(c), title: `commit ${c}`, parentCount: 1, verified: { ok: true, reason: "", signer: "Dana" }, ...extra });
const unsigned = (c: string): HistoryCommit => ({ sha: sha(c), title: `commit ${c}`, parentCount: 1, verified: { ok: false, reason: "gpg.error.not_signed_commit", signer: null } });
const all = { merge: true, rebase: true, squash: true };
const linear = { merge: false, rebase: true, squash: true };

describe("signatureState", () => {
  it("tells verified, unsigned, unverified and not known apart", () => {
    expect(signatureState(signed("a"))).toBe("verified");
    expect(signatureState(unsigned("b"))).toBe("unsigned");
    expect(signatureState({ ...signed("c"), verified: { ok: false, reason: "gpg.error.no_gpg_keys_found", signer: null } })).toBe("unverified");
    expect(signatureState({ ...signed("d"), verified: null })).toBe("not_known");
  });
});

describe("merge styles and linear history", () => {
  it("is linear only when the server says merge commits aren't allowed", () => {
    expect(isLinear(linear)).toBe(true);
    expect(isLinear(all)).toBe(false);
    expect(isLinear({ merge: null, rebase: null, squash: null })).toBe(false);
  });

  it("offers only what the server allows, and no rebase of merge commits into linear history", () => {
    expect(allowedMergeStyles(all, false)).toEqual(["merge", "squash", "rebase"]);
    expect(allowedMergeStyles(linear, false)).toEqual(["squash", "rebase"]);
    expect(allowedMergeStyles(linear, true)).toEqual(["squash"]);
    expect(allowedMergeStyles({ merge: null, rebase: null, squash: null }, true)).toEqual(["merge", "squash", "rebase"]);
  });

  it("leaves stacked branches alone when the target needs signed commits the server can't write", () => {
    expect(restackStyle(all, { signedRequired: true, serverSigns: false })).toBe("none");
    expect(restackStyle(all, { signedRequired: true, serverSigns: null })).toBe("none");
    // Protection that couldn't be read changes nothing: the server still enforces it.
    expect(restackStyle(all, { signedRequired: null, serverSigns: null })).toBe("merge");
    // Seen on Gitea 1.25: an update by merge gets the server's signature, rebased commits don't.
    expect(restackStyle(all, { signedRequired: true, serverSigns: true })).toBe("merge");
    expect(restackStyle(linear, { signedRequired: true, serverSigns: true })).toBe("none");
  });

  it("rebases stacked pull requests only for linear repositories whose server allows updating by rebase", () => {
    expect(restackStyle(linear)).toBe("rebase");
    expect(restackStyle(all)).toBe("merge");
    expect(restackStyle({ merge: false, rebase: false, squash: true })).toBe("rebase");
    expect(restackStyle({ merge: false, rebase: true, squash: true, rebaseUpdate: false })).toBe("merge");
  });
});

describe("historyVerdict and historyRefusal", () => {
  it("passes when every commit is verified and the branch requires it", () => {
    const v = historyVerdict([signed("a"), signed("b")], { signedRequired: true, styles: all });
    expect(v.verifiedCount).toBe(2);
    expect(v.blocking).toEqual([]);
    expect(v.line).toContain("2 of 2 commits verified as signed");
    expect(historyRefusal(v, "merge")).toBeNull();
  });

  it("refuses when the branch requires signatures and one isn't verified, naming it", () => {
    const v = historyVerdict([signed("a"), unsigned("b")], { signedRequired: true, styles: all });
    const r = historyRefusal(v, "squash");
    expect(r?.error).toBe("unsigned_commits");
    expect(r?.reasons[0]).toContain(`${sha("b").slice(0, 7)} (not signed)`);
  });

  it("never counts a signature V19 couldn't read as a pass", () => {
    const v = historyVerdict([{ ...signed("a"), verified: null }], { signedRequired: true, styles: all });
    expect(historyRefusal(v, "merge")?.error).toBe("unsigned_commits");
    expect(v.signatureProblems[0]).toContain("signature not known");
  });

  it("doesn't block on unsigned commits when the branch doesn't require signatures", () => {
    const v = historyVerdict([unsigned("a")], { signedRequired: false, styles: all });
    expect(v.blocking).toEqual([]);
    expect(historyRefusal(v, "merge")).toBeNull();
  });

  it("says plainly when branch protection couldn't be read", () => {
    const v = historyVerdict([signed("a")], { signedRequired: null, styles: all });
    expect(v.line).toContain("couldn't read the target branch's protection");
    expect(v.blocking).toEqual([]);
  });

  it("refuses a merge commit into linear history, and a rebase of merge commits", () => {
    const v = historyVerdict([signed("a"), signed("b", { parentCount: 2 })], { signedRequired: false, styles: linear });
    expect(v.mergeCommits).toEqual([sha("b")]);
    expect(v.allowedStyles).toEqual(["squash"]);
    expect(v.line).toContain("only squash keeps it linear");
    expect(historyRefusal(v, "merge")?.error).toBe("merge_style_not_allowed");
    expect(historyRefusal(v, "rebase")?.error).toBe("merge_style_not_allowed");
    expect(historyRefusal(v, "squash")).toBeNull();
  });

  it("treats a full page of commits as possibly incomplete when signatures are required", () => {
    const commits = Array.from({ length: 50 }, (_, i) => ({ ...signed("a"), sha: i.toString(16).padStart(40, "0") }));
    const v = historyVerdict(commits, { signedRequired: true, styles: all });
    expect(v.partial).toBe(true);
    expect(historyRefusal(v, "merge")?.error).toBe("unsigned_commits");
  });

  it("says up front that the server refuses every merge when it has no signing key", () => {
    const v = historyVerdict([signed("a")], { signedRequired: true, serverSigns: false, styles: all });
    expect(v.serverCannotSign).toBe(true);
    expect(v.blocking.join(" ")).toContain("no signing key");
    expect(historyRefusal(v, "merge")?.error).toBe("server_cannot_sign");
    expect(historyVerdict([signed("a")], { signedRequired: true, serverSigns: null, styles: all }).serverCannotSign).toBe(false);
    expect(historyVerdict([signed("a")], { signedRequired: false, serverSigns: false, styles: all }).blocking).toEqual([]);
  });

  it("refuses everything when the repository allows no usable style", () => {
    const v = historyVerdict([signed("a")], { signedRequired: false, styles: { merge: false, rebase: false, squash: false } });
    expect(v.allowedStyles).toEqual([]);
    expect(historyRefusal(v, "squash")?.error).toBe("merge_style_not_allowed");
  });
});

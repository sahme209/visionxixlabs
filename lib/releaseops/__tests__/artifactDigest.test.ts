import { describe, expect, it } from "vitest";
import { evaluateDigestResult, shortDigest } from "../artifactDigest";

const a = `sha256:${"a".repeat(64)}`, b = `sha256:${"b".repeat(64)}`;
describe("build-once artifact decision", () => {
  it("the first digest for a release is the reference and passes", () => {
    expect(evaluateDigestResult({ reportedStatus: "passed", digest: a, referenceDigest: null })).toEqual({ status: "passed", reason: null });
  });
  it("the same digest in a later environment passes; a different one fails even if CI says passed", () => {
    expect(evaluateDigestResult({ reportedStatus: "passed", digest: a, referenceDigest: a })).toEqual({ status: "passed", reason: null });
    expect(evaluateDigestResult({ reportedStatus: "passed", digest: b, referenceDigest: a })).toEqual({ status: "failed", reason: "digest_changed" });
  });
  it("a pass without a digest is an error; a CI failure stays a failure", () => {
    expect(evaluateDigestResult({ reportedStatus: "passed", digest: null, referenceDigest: a })).toEqual({ status: "error", reason: "digest_missing" });
    expect(evaluateDigestResult({ reportedStatus: "failed", digest: null, referenceDigest: null })).toEqual({ status: "failed", reason: null });
  });
  it("shortens digests for display", () => expect(shortDigest(a)).toBe(`sha256:aaaaaa…aaaa`));
});

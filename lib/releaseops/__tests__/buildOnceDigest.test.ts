import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { pickBuildOnceDigest } from "../buildOnceDigest";

const a = `sha256:${"a".repeat(64)}`, b = `sha256:${"b".repeat(64)}`;
describe("pickBuildOnceDigest", () => {
  it("deploys the first digest reported for the release when it passed", () => {
    expect(pickBuildOnceDigest([{ artifactDigest: a, status: "passed" }, { artifactDigest: a, status: "passed" }])).toEqual({ ok: true, digest: a, signed: false });
  });
  it("refuses when another check passed with different bytes", () => {
    expect(pickBuildOnceDigest([{ artifactDigest: a, status: "passed" }, { artifactDigest: b, status: "passed" }])).toEqual({ ok: false, error: "artifact_digest_conflict" });
  });
  it("ignores failed reports entirely, so they can't poison the release", () => {
    expect(pickBuildOnceDigest([{ artifactDigest: a, status: "passed" }, { artifactDigest: b, status: "failed" }])).toEqual({ ok: true, digest: a, signed: false });
    expect(pickBuildOnceDigest([{ artifactDigest: b, status: "failed" }, { artifactDigest: a, status: "passed" }])).toEqual({ ok: true, digest: a, signed: false });
    expect(pickBuildOnceDigest([{ artifactDigest: a, status: "failed" }])).toEqual({ ok: false, error: "artifact_digest_required" });
    expect(pickBuildOnceDigest([])).toEqual({ ok: false, error: "artifact_digest_required" });
  });
  it("when signing is required, an unsigned passing result from another check never qualifies", () => {
    expect(pickBuildOnceDigest([{ artifactDigest: a, status: "passed", signed: false }], { requireSigned: true })).toEqual({ ok: false, error: "artifact_signature_required" });
    expect(pickBuildOnceDigest([{ artifactDigest: a, status: "passed", signed: false }, { artifactDigest: a, status: "passed", signed: true }], { requireSigned: true })).toEqual({ ok: true, digest: a, signed: true });
  });
});

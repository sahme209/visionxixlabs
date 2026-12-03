import { describe, expect, it } from "vitest";
import { decideReleaseRequestLink, readReleaseRequestId } from "../releaseRequestLink";

const open = { id: "req_1", status: "submitted", submittedAt: new Date(), closedAt: null, githubRepositories: ["Acme/Widgets"] };

describe("release request links", () => {
  it("reads an optional, well-formed id", () => {
    expect(readReleaseRequestId(undefined)).toBeUndefined();
    expect(readReleaseRequestId("")).toBeUndefined();
    expect(readReleaseRequestId(" req_1 ")).toBe("req_1");
    expect(readReleaseRequestId("bad id!")).toBeNull();
    expect(readReleaseRequestId(42)).toBeNull();
  });
  it("links only a submitted, open request that covers the repository", () => {
    expect(decideReleaseRequestLink(open, "acme/widgets")).toEqual({ ok: true, releaseRequestId: "req_1" });
    expect(decideReleaseRequestLink({ ...open, githubRepositories: [] }, "acme/anything")).toMatchObject({ ok: true });
    expect(decideReleaseRequestLink(null, "acme/widgets")).toMatchObject({ ok: false, error: "release_request_not_found" });
    expect(decideReleaseRequestLink({ ...open, status: "draft", submittedAt: null }, "acme/widgets")).toMatchObject({ error: "release_request_not_submitted" });
    expect(decideReleaseRequestLink({ ...open, closedAt: new Date() }, "acme/widgets")).toMatchObject({ error: "release_request_closed" });
    expect(decideReleaseRequestLink(open, "acme/other")).toMatchObject({ error: "release_request_repository_mismatch", message: expect.stringContaining("Acme/Widgets") });
  });
});

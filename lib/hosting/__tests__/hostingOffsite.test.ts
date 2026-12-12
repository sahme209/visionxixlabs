import { describe, expect, it } from "vitest";
import { newestOwed, offsiteKey, offsitePolicies, offsiteSentence, offsiteSubject, shouldHandOut, validateOffsiteInput } from "../hostingOffsite";

const ARN = "arn:aws:iam::123456789012:role/v19-backups";

describe("off-site backups", () => {
  it("validates input and defaults the folder", () => {
    expect(validateOffsiteInput({ region: "us-east-1", bucket: "acme-backups", prefix: "", roleArn: ARN })).toEqual({ ok: true, value: { region: "us-east-1", bucket: "acme-backups", prefix: "v19-backups/", roleArn: ARN } });
    expect(validateOffsiteInput({ region: "us-east-1", bucket: "acme-backups", prefix: "/a/b", roleArn: ARN })).toMatchObject({ ok: true, value: { prefix: "a/b/" } });
    expect(validateOffsiteInput({ region: "nowhere", bucket: "b-1", roleArn: ARN })).toEqual({ ok: false, error: "region_invalid" });
    expect(validateOffsiteInput({ region: "us-east-1", bucket: "10.0.0.1", roleArn: ARN })).toEqual({ ok: false, error: "bucket_invalid" });
    expect(validateOffsiteInput({ region: "us-east-1", bucket: "abc", prefix: "../x", roleArn: ARN })).toEqual({ ok: false, error: "prefix_invalid" });
    expect(validateOffsiteInput({ region: "us-east-1", bucket: "abc", roleArn: "arn:aws:iam::1:user/x" })).toEqual({ ok: false, error: "role_arn_invalid" });
  });

  it("asks only for PutObject under the folder, trusted for this workspace", () => {
    const p = offsitePolicies({ issuerHost: "visionxixlabs.com", workspaceId: "ws1", roleArn: ARN, bucket: "acme", prefix: "v19-backups/" });
    expect(JSON.parse(p.permissionPolicy).Statement[0]).toEqual({ Effect: "Allow", Action: "s3:PutObject", Resource: "arn:aws:s3:::acme/v19-backups/*" });
    expect(p.trustPolicy).toContain(offsiteSubject("ws1"));
    expect(p.trustPolicy).toContain("arn:aws:iam::123456789012:oidc-provider/visionxixlabs.com");
  });

  it("builds keys only from plain names", () => {
    expect(offsiteKey("p/", "disk", "uploads", "2026.tar.gz")).toBe("p/disks/uploads/2026.tar.gz");
    expect(offsiteKey("p/", "database", "main", "x.sql.gz")).toBe("p/databases/main/x.sql.gz");
    expect(offsiteKey("p/", "disk", "../x", "a")).toBeNull();
    expect(offsiteKey("p/", "disk", "ok", "../a")).toBeNull();
  });

  it("owes only the newest backup, never a before-restore copy", () => {
    expect(newestOwed([{ file: "b2" }, { file: "b1" }], new Set())).toBe("b2");
    expect(newestOwed([{ file: "b2" }], new Set(["b2"]))).toBeNull();
    expect(newestOwed([{ file: "before-restore-1" }, { file: "b1" }], new Set())).toBe("b1");
    expect(newestOwed("nope", new Set())).toBeNull();
  });

  it("hands a copy out again only after its address may have expired", () => {
    const now = new Date("2026-12-12T12:00:00Z");
    expect(shouldHandOut({ status: "requested", attempts: 0, handedAt: null }, now)).toBe(true);
    expect(shouldHandOut({ status: "requested", attempts: 1, handedAt: new Date("2026-12-12T11:50:00Z") }, now)).toBe(false);
    expect(shouldHandOut({ status: "requested", attempts: 1, handedAt: new Date("2026-12-12T11:30:00Z") }, now)).toBe(true);
    expect(shouldHandOut({ status: "requested", attempts: 3, handedAt: null }, now)).toBe(false);
    expect(shouldHandOut({ status: "copied", attempts: 0, handedAt: null }, now)).toBe(false);
  });

  it("says plainly where backups are", () => {
    expect(offsiteSentence({ configured: false, lastCopiedAt: null, failing: 0 })).toMatch(/stay on each server/);
    expect(offsiteSentence({ configured: true, lastCopiedAt: null, failing: 1 })).toMatch(/No backup has been copied yet.*1 copy failed/);
  });
});

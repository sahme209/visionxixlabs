import { describe, expect, it } from "vitest";
import { pinnedImage, validateServiceTarget } from "../serviceTargets";

const good = { repositoryFullName: "acme/checkout", roleArn: "arn:aws:iam::123456789012:role/v19-deploy", region: "us-east-1", ecsCluster: "prod", ecsService: "checkout", containerName: "app", imageRepository: "123456789012.dkr.ecr.us-east-1.amazonaws.com/checkout" };
describe("validateServiceTarget", () => {
  it("accepts a complete target", () => expect(validateServiceTarget(good)).toMatchObject({ ok: true }));
  it.each([
    ["repositoryFullName", "acme", "repository_invalid"],
    ["roleArn", "arn:aws:iam::1:role/x", "role_arn_invalid"],
    ["region", "mars", "region_invalid"],
    ["ecsCluster", "a b", "cluster_invalid"],
    ["ecsService", "$(rm)", "service_invalid"],
    ["containerName", "", "container_invalid"],
    ["imageRepository", "ghcr.io/acme/app:latest", "image_repository_invalid"],
    ["imageRepository", "ghcr.io/acme/app@sha256:" + "a".repeat(64), "image_repository_invalid"],
    ["imageRepository", "app", "image_repository_invalid"],
  ])("refuses a bad %s", (field, value, error) => expect(validateServiceTarget({ ...good, [field]: value })).toEqual({ ok: false, error }));
});
describe("pinnedImage", () => {
  it("pins the repository to the digest", () => expect(pinnedImage("ghcr.io/acme/app", "sha256:" + "a".repeat(64))).toBe("ghcr.io/acme/app@sha256:" + "a".repeat(64)));
  it("refuses a tag or malformed digest", () => {
    expect(pinnedImage("ghcr.io/acme/app", "latest")).toBeNull();
    expect(pinnedImage("ghcr.io/acme/app:1", "sha256:" + "a".repeat(64))).toBeNull();
  });
});

describe("validateWorkflowTarget", () => {
  it("accepts a bare file name or a pasted .github/workflows path", async () => {
    const { validateWorkflowTarget } = await import("../serviceTargets");
    expect(validateWorkflowTarget({ repositoryFullName: "Acme/App", workflowFile: "v19-deploy.yml" })).toEqual({ ok: true, value: { repositoryFullName: "acme/app", workflowFile: "v19-deploy.yml" } });
    expect(validateWorkflowTarget({ repositoryFullName: "acme/app", workflowFile: ".github/workflows/v19-deploy.yml" })).toEqual({ ok: true, value: { repositoryFullName: "acme/app", workflowFile: "v19-deploy.yml" } });
    expect(validateWorkflowTarget({ repositoryFullName: "acme/app", workflowFile: "../secrets.yml" })).toEqual({ ok: false, error: "workflow_file_invalid" });
    expect(validateWorkflowTarget({ repositoryFullName: "acme/app", workflowFile: "other/dir/x.yml" })).toEqual({ ok: false, error: "workflow_file_invalid" });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
const getFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ getFile }));
import { verifyImageWorkflowAtCommit } from "../imageWorkflowVerification";
import { AWS_ECS_IMAGE_DEPLOY_WORKFLOW_TEMPLATE } from "../awsEcsImageDeployWorkflowTemplate";

const input = { owner: "acme", repo: "shop", commitSha: "a".repeat(40), installationToken: "t" };
describe("verifyImageWorkflowAtCommit", () => {
  beforeEach(() => getFile.mockReset());
  it("accepts the exact template read at the deployed commit", async () => {
    getFile.mockResolvedValue({ ok: true, data: { content: AWS_ECS_IMAGE_DEPLOY_WORKFLOW_TEMPLATE } });
    expect(await verifyImageWorkflowAtCommit(input)).toEqual({ ok: true });
    expect(getFile).toHaveBeenCalledWith(expect.objectContaining({ branch: input.commitSha, path: ".github/workflows/v19-deploy-aws-ecs-image.yml" }));
  });
  it("refuses any edit, even one line", async () => {
    getFile.mockResolvedValue({ ok: true, data: { content: AWS_ECS_IMAGE_DEPLOY_WORKFLOW_TEMPLATE.replace("services-stable", "services-inactive") } });
    expect(await verifyImageWorkflowAtCommit(input)).toEqual({ ok: false, error: "image_workflow_modified" });
  });
  it("reports a missing file and other read failures separately", async () => {
    getFile.mockResolvedValueOnce({ ok: false, error: "github_404: Not Found" });
    expect(await verifyImageWorkflowAtCommit(input)).toEqual({ ok: false, error: "image_workflow_missing" });
    getFile.mockResolvedValueOnce({ ok: false, error: "github_500: boom" });
    expect(await verifyImageWorkflowAtCommit(input)).toEqual({ ok: false, error: "image_workflow_unavailable" });
    getFile.mockRejectedValueOnce(new Error("net"));
    expect(await verifyImageWorkflowAtCommit(input)).toEqual({ ok: false, error: "image_workflow_unavailable" });
  });
  it("refuses a ref that isn't a full commit SHA without reading GitHub", async () => {
    expect(await verifyImageWorkflowAtCommit({ ...input, commitSha: "main" })).toEqual({ ok: false, error: "image_workflow_unavailable" });
    expect(getFile).not.toHaveBeenCalled();
  });
});

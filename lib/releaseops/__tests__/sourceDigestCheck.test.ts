import { describe, expect, it } from "vitest";
import { checkSpecSchemas } from "../deploymentChecks";

describe("build-once artifact checks for source or file digests", () => {
  it("accepts a check without a container image", () => {
    expect(checkSpecSchemas.artifact_digest.safeParse({}).success).toBe(true);
    expect(checkSpecSchemas.artifact_digest.safeParse({ signerWorkflow: "https://github.com/acme/web/.github/workflows/test.yml@refs/heads/main" }).success).toBe(true);
  });
  it("still validates an image when one is given", () => {
    expect(checkSpecSchemas.artifact_digest.safeParse({ image: "ghcr.io/acme/web" }).success).toBe(true);
    expect(checkSpecSchemas.artifact_digest.safeParse({ image: "ghcr.io/acme/web:latest" }).success).toBe(false);
  });
});

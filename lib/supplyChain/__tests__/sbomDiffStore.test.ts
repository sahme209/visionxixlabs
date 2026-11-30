import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ result: vi.fn(), execution: vi.fn(), checks: vi.fn(async () => [] as unknown[]) }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentCheckResult: { findMany: async (a: unknown) => { const r = await db.result(a); return r ? [r] : []; } }, deploymentExecution: { findFirst: db.execution }, deploymentCheck: { findMany: db.checks } } }));
import { readSbomChange } from "../sbomDiffStore";

const input = { organizationId: "o", environmentId: "e", repositoryFullName: "acme/web", candidateDigest: "sha256:new" };
describe("readSbomChange", () => {
  it("compares the candidate with the image running in the environment", async () => {
    db.result.mockImplementation(async ({ where }: { where: { artifactDigest: string } }) => ({ detail: { sbom: where.artifactDigest === "sha256:new" ? [{ name: "a", version: "2", ecosystem: "npm" }] : [{ name: "a", version: "1", ecosystem: "npm" }, { name: "b", version: "1", ecosystem: "npm" }] } }));
    db.execution.mockResolvedValue({ artifactDigest: "sha256:old" });
    expect(await readSbomChange(input)).toMatchObject({ status: "ready", runningDigest: "sha256:old", added: 0, removed: 1, changed: 1, unchanged: 0 });
  });
  it("says when there is nothing to compare, or no bill of materials, or the read failed", async () => {
    db.result.mockResolvedValue({ detail: { sbom: [] } }); db.execution.mockResolvedValue(null);
    expect(await readSbomChange(input)).toEqual({ status: "first_release" });
    db.result.mockResolvedValue(null);
    expect(await readSbomChange(input)).toEqual({ status: "not_reported" });
    db.result.mockRejectedValue(new Error("db down"));
    expect(await readSbomChange(input)).toEqual({ status: "unavailable" });
  });
  it("uses only signature-verified bills of materials when signing is required", async () => {
    db.checks.mockResolvedValue([{ spec: { signerWorkflow: "https://github.com/a/b/.github/workflows/r.yml@refs/heads/main" } }]);
    db.result.mockResolvedValue({ detail: { sbom: [{ name: "openssl", version: "1.0.1f", ecosystem: null }] } });
    db.execution.mockResolvedValue({ artifactDigest: "sha256:old" });
    expect(await readSbomChange(input)).toEqual({ status: "not_reported" });
    db.checks.mockResolvedValue([]);
  });
});

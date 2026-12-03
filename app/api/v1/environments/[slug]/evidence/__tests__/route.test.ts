// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  env: vi.fn(),
  exec: vi.fn(),
  digest: vi.fn(),
  sbom: vi.fn(),
}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, deploymentExecution: { findFirst: m.exec } } }));
vi.mock("@/lib/releaseops/buildOnceDigest", () => ({ buildOnceDigestFor: m.digest }));
vi.mock("@/lib/supplyChain/sbomDiffStore", () => ({ readSbomChange: m.sbom }));
import { GET } from "../route";

const sha = "a".repeat(40);
const digest = `sha256:${"b".repeat(64)}`;
const get = (query = "") => GET(new NextRequest(`http://localhost/api/v1/environments/production/evidence${query}`, { headers: { authorization: "Bearer k" } }), { params: Promise.resolve({ slug: "production" }) });

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ ok: true, organizationId: "o", apiKeyId: "k1", scopes: ["audit:read"] });
  m.env.mockResolvedValue({ id: "env1", tier: "prod" });
  m.exec.mockResolvedValue({ id: "x1", repositoryFullName: "Acme/Api", sourceRef: "main", sourceCommitSha: sha, artifactDigest: digest, branchPolicyId: "bp1", pullRequestUrl: "https://github.com/acme/api/pull/4", status: "completed", conclusion: "success", createdAt: new Date("2026-12-01T00:00:00Z") });
  m.digest.mockResolvedValue({ ok: true, digest, signed: true, provenance: { signer: "acme/api/.github/workflows/build.yml", sourceRepository: "acme/api", sourceCommit: sha, predicateType: "https://slsa.dev/provenance/v1", slsa: true } });
  m.sbom.mockResolvedValue({ status: "ready", runningDigest: `sha256:${"c".repeat(64)}`, added: 2, removed: 1, changed: 3, unchanged: 40, detail: { added: [], removed: [], changed: [] } });
});

it("reports digest, SBOM summary, verified provenance and branch policy for the latest deployment", async () => {
  const res = await get();
  expect(res.status).toBe(200);
  const { data } = await res.json();
  expect(data).toMatchObject({ commit: sha, buildOnce: { status: "recorded", digest }, sbom: { status: "ready", added: 2, removed: 1, changed: 3 }, provenance: { status: "verified", slsa: true }, branchPolicy: { status: "enforced" } });
  expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "audit:read" }));
  expect(m.sbom).toHaveBeenCalledWith(expect.objectContaining({ repositoryFullName: "acme/api", candidateDigest: digest }));
});

it("says when the digest is missing or provenance failed, and validates the commit", async () => {
  m.digest.mockResolvedValueOnce({ ok: false, error: "artifact_signature_required" });
  m.exec.mockResolvedValueOnce({ id: "x1", repositoryFullName: "acme/api", sourceRef: "main", sourceCommitSha: sha, artifactDigest: null, branchPolicyId: null, pullRequestUrl: null, status: "completed", conclusion: "failure", createdAt: new Date() });
  const { data } = await (await get(`?commit=${sha}`)).json();
  expect(data).toMatchObject({ buildOnce: { status: "missing", digest: null }, provenance: { status: "failed" }, branchPolicy: { status: "none" }, sbom: { status: "not_reported" } });
  expect(m.exec).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ sourceCommitSha: sha }) }));
  expect((await get("?commit=abc")).status).toBe(422);
  m.exec.mockResolvedValueOnce(null);
  expect((await get()).status).toBe(404);
});

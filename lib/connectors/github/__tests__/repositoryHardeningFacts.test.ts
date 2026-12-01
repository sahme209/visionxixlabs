import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { getRepositoryHardeningFacts } from "../githubWriteClient";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
const route = (routes: Record<string, Response>) => fetchMock.mockImplementation(async (input: unknown) => {
  const url = typeof input === "string" ? input : String((input as { url?: string })?.url ?? input);
  const key = Object.keys(routes).find((k) => url.endsWith(k));
  return key ? routes[key] : res(500, {});
});
beforeEach(() => fetchMock.mockReset());

it("reads the default branch's protection, rules, Actions policy and push protection", async () => {
  route({
    "/repos/acme/api": res(200, { default_branch: "trunk", security_and_analysis: { secret_scanning_push_protection: { status: "enabled" } } }),
    "/branches/trunk/protection": res(200, { allow_force_pushes: { enabled: false } }),
    "/rules/branches/trunk?per_page=100": res(200, [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }]),
    "/actions/permissions": res(200, { enabled: true, allowed_actions: "selected" }),
  });
  const r = await getRepositoryHardeningFacts({ owner: "acme", repo: "api", branch: null, installationToken: "t" });
  expect(r).toEqual({ ok: true, data: { branch: "trunk", classic: { allow_force_pushes: { enabled: false } }, rules: [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }], actions: { enabled: true, allowed_actions: "selected" }, pushProtection: "enabled" } });
});

it("treats an unprotected branch as no classic protection and an unreadable Actions policy as unknown", async () => {
  route({
    "/repos/acme/api": res(200, { default_branch: "main" }),
    "/branches/release%2F1/protection": res(404, { message: "Branch not protected" }),
    "/rules/branches/release%2F1?per_page=100": res(200, []),
    "/actions/permissions": res(403, { message: "forbidden" }),
  });
  const r = await getRepositoryHardeningFacts({ owner: "acme", repo: "api", branch: "release/1", installationToken: "t" });
  expect(r).toEqual({ ok: true, data: { branch: "release/1", classic: null, rules: [], actions: null, pushProtection: null } });
});

it("fails when protection can't be read for another reason", async () => {
  route({
    "/repos/acme/api": res(200, { default_branch: "main" }),
    "/branches/main/protection": res(403, { message: "Resource not accessible by integration" }),
    "/rules/branches/main?per_page=100": res(200, []),
    "/actions/permissions": res(200, {}),
  });
  const r = await getRepositoryHardeningFacts({ owner: "acme", repo: "api", branch: null, installationToken: "t" });
  expect(r.ok).toBe(false);
  expect(!r.ok && r.error.startsWith("github_403")).toBe(true);
});

import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
import { BuildkiteReadClient, parseBuildkiteBuilds } from "../buildkiteReadClient";
describe("Buildkite", () => {
  it("keeps the newest build per pipeline", () => {
    const jobs = parseBuildkiteBuilds([
      { number: 12, state: "failed", web_url: "https://buildkite.com/acme/web/builds/12", pipeline: { name: "web" }, finished_at: "2026-12-01T10:00:00Z" },
      { number: 11, state: "passed", pipeline: { name: "web" } },
      { number: 3, state: "running", web_url: "https://evil.example/x", pipeline: { name: "api" } },
    ]);
    expect(jobs).toEqual([
      { name: "web", url: "https://buildkite.com/acme/web/builds/12", lastBuild: { number: 12, result: "FAILURE", at: "2026-12-01T10:00:00.000Z" } },
      { name: "api", url: null, lastBuild: { number: 3, result: "IN_PROGRESS", at: null } },
    ]);
    expect(() => parseBuildkiteBuilds({})).toThrow("buildkite_response_invalid");
  });
  it("reads one organization's newest builds with a bearer token", async () => {
    const calls = capture([]);
    await new BuildkiteReadClient("b".repeat(40), "acme", "main").listJobs();
    expect(calls()[0][0]).toBe("https://api.buildkite.com/v2/organizations/acme/builds?per_page=100&branch=main");
    expect(calls()[0][1]).toMatchObject({ headers: { authorization: `Bearer ${"b".repeat(40)}` } });
    expect(() => new BuildkiteReadClient("b".repeat(40), "Acme/../x", null)).toThrow("buildkite_org_invalid");
  });
  it("accepts the current dotted token format seen on a real account (2026-12-03)", () => {
    // Real tokens now look like bkua_<id>.<secret>; this fixture only copies that shape.
    expect(() => new BuildkiteReadClient("bkua_MTI3NTgw.AbCdEfGhIjKlMnOpQrStUvWx", "visionxixlabs", null)).not.toThrow();
    expect(() => new BuildkiteReadClient("bkua_x.y z", "acme", null)).toThrow("buildkite_token_invalid");
    expect(() => new BuildkiteReadClient("bkua_..", "acme", null)).toThrow("buildkite_token_invalid");
  });
});

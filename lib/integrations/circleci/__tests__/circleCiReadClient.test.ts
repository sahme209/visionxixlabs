import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());
const capture = (body: unknown) => { const f = vi.fn(async () => Response.json(body)); vi.stubGlobal("fetch", f); return () => f.mock.calls.map((c) => c as unknown as [string, RequestInit]); };
import { CircleCiReadClient, parseCircleWorkflows } from "../circleCiReadClient";
const TOKEN = "a".repeat(40), WF = "1b2c3d4e-0000-4000-8000-000000000001";
describe("CircleCI", () => {
  it("maps workflow statuses onto CI results with an app link", () => {
    const jobs = parseCircleWorkflows({ items: [{ id: WF, name: "build", status: "failed", project_slug: "gh/acme/web", stopped_at: "2026-12-01T10:00:00Z" }, { id: "bad", name: "x", status: "success" }] }, 42);
    expect(jobs).toEqual([{ name: "build", url: `https://app.circleci.com/pipelines/gh/acme/web/42/workflows/${WF}`, lastBuild: { number: 42, result: "FAILURE", at: "2026-12-01T10:00:00.000Z" } }]);
  });
  it("reads the newest pipeline on the branch, then its workflows, with the Circle-Token header", async () => {
    const f = vi.fn(async (url: string) => url.includes("/workflow") ? Response.json({ items: [{ id: WF, name: "deploy", status: "running" }] }) : Response.json({ items: [{ id: "2b2c3d4e-0000-4000-8000-000000000002", number: 7 }] }));
    vi.stubGlobal("fetch", f);
    const jobs = await new CircleCiReadClient(TOKEN, "gh/acme/web", "main").listJobs();
    expect(jobs[0]).toMatchObject({ name: "deploy", lastBuild: { number: 7, result: "IN_PROGRESS" } });
    const [first, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(first).toBe("https://circleci.com/api/v2/project/gh/acme/web/pipeline?branch=main");
    expect(init).toMatchObject({ method: "GET", headers: { "circle-token": TOKEN } });
    expect(f.mock.calls[1][0]).toBe("https://circleci.com/api/v2/pipeline/2b2c3d4e-0000-4000-8000-000000000002/workflow");
  });
  it("reads the workflow shapes returned by a real account (2026-12-03, public test repo)", () => {
    // Copied from the v2 API for sahme209/v19-ci-sandbox: pipeline 4 on main passed, pipeline 2 on fail failed.
    const pass = parseCircleWorkflows({ items: [{ id: "e37172ec-37d5-4242-8fea-b151804014c0", name: "v19-live", status: "success", project_slug: "gh/sahme209/v19-ci-sandbox", created_at: "2026-12-03T13:35:13.513Z", stopped_at: "2026-12-03T13:35:19.697Z" }], next_page_token: null }, 4);
    const fail = parseCircleWorkflows({ items: [{ id: "369fc25a-4812-4df5-ac80-9972527acdfb", name: "v19-live", status: "failed", project_slug: "gh/sahme209/v19-ci-sandbox", created_at: "2026-12-03T13:34:24.865Z", stopped_at: "2026-12-03T13:34:30.599Z" }], next_page_token: null }, 2);
    expect(pass).toEqual([{ name: "v19-live", url: "https://app.circleci.com/pipelines/gh/sahme209/v19-ci-sandbox/4/workflows/e37172ec-37d5-4242-8fea-b151804014c0", lastBuild: { number: 4, result: "SUCCESS", at: "2026-12-03T13:35:19.697Z" } }]);
    expect(fail[0].lastBuild).toEqual({ number: 2, result: "FAILURE", at: "2026-12-03T13:34:30.599Z" });
  });
  it("refuses bad slugs, branches and tokens", () => {
    expect(() => new CircleCiReadClient(TOKEN, "gh/../x", "main")).toThrow("circleci_project_invalid");
    expect(() => new CircleCiReadClient(TOKEN, "gh/acme/web", "../main")).toThrow("circleci_branch_invalid");
    expect(() => new CircleCiReadClient("short", "gh/acme/web", "main")).toThrow("circleci_token_invalid");
  });
});

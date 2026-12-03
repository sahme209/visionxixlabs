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
  it("refuses bad slugs, branches and tokens", () => {
    expect(() => new CircleCiReadClient(TOKEN, "gh/../x", "main")).toThrow("circleci_project_invalid");
    expect(() => new CircleCiReadClient(TOKEN, "gh/acme/web", "../main")).toThrow("circleci_branch_invalid");
    expect(() => new CircleCiReadClient("short", "gh/acme/web", "main")).toThrow("circleci_token_invalid");
  });
});

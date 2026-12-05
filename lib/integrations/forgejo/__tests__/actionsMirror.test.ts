// V19 Code: every GitHub Action our workflows use is mirrored onto the forge (scripts/forge/mirror-actions.mjs).
import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

type Result = { repo: string; outcome: string; target?: string; reason?: string };
type FetchImpl = ((url: URL | string, init?: RequestInit) => Promise<Response>) & { calls: Array<[URL | string, RequestInit | undefined]> };
type ActionsModule = {
  actionsUsed(texts: string[]): string[];
  readWorkflows(root: string): string[];
  mirrorActions(opts: { origin: string; token: string; actions: string[]; apply: boolean; fetchImpl: FetchImpl }): Promise<Result[]>;
};
type GithubModule = {
  mirrorRepositories(opts: { origin: string; token: string; repos: string[]; owner: string; interval: string; apply: boolean; fetchImpl: FetchImpl }): Promise<Result[]>;
};

const root = process.cwd();
const load = <T,>(file: string) => import(pathToFileURL(join(root, "scripts/forge", file)).href) as Promise<T>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function fakeFetch(...responses: Response[]): FetchImpl {
  const calls: FetchImpl["calls"] = [];
  const fn = (async (url: URL | string, init?: RequestInit) => { calls.push([url, init]); return responses.shift() ?? json(500, {}); }) as FetchImpl;
  fn.calls = calls;
  return fn;
}

describe("actionsUsed", () => {
  it("lists external actions once, skipping local, docker and commented lines", async () => {
    const { actionsUsed } = await load<ActionsModule>("mirror-actions.mjs");
    const text = [
      "steps:",
      "  - uses: actions/checkout@v7",
      "  - uses: actions/checkout@3d3c42e5aaaa # v7",
      "  - name: cache",
      "    uses: 'actions/cache@v6'",
      "  - uses: github/codeql-action/init@v3",
      "  - uses: ./.github/actions/local",
      "  - uses: docker://alpine:3",
      "  # - uses: evil/commented@v1",
      "jobs:",
      "  call:",
      "    uses: ./.github/workflows/reusable.yml",
    ].join("\n");
    expect(actionsUsed([text])).toEqual(["actions/cache", "actions/checkout", "github/codeql-action"]);
  });

  it("finds every action the real workflows use", async () => {
    const { actionsUsed, readWorkflows } = await load<ActionsModule>("mirror-actions.mjs");
    const found = actionsUsed(readWorkflows(root));
    expect(found).toContain("actions/checkout");
    expect(found.every((a) => /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/.test(a))).toBe(true);
  });
});

describe("mirrorActions", () => {
  it("plans the organization and its mirrors in a dry run without creating anything", async () => {
    const { mirrorActions } = await load<ActionsModule>("mirror-actions.mjs");
    const fetchImpl = fakeFetch(json(404, {}));
    const results = await mirrorActions({ origin: "https://f.test", token: "t", actions: ["acme/one", "acme/two"], apply: false, fetchImpl });
    expect(results).toEqual([
      { repo: "acme/one", outcome: "planned", target: "acme/one" },
      { repo: "acme/two", outcome: "planned", target: "acme/two" },
    ]);
    expect(fetchImpl.calls).toHaveLength(1);
  });

  it("creates a public organization and public mirrors under the action's own name", async () => {
    const { mirrorActions } = await load<ActionsModule>("mirror-actions.mjs");
    const fetchImpl = fakeFetch(json(404, {}), json(201, {}), json(404, {}), json(201, { full_name: "acme/one" }));
    const results = await mirrorActions({ origin: "https://f.test", token: "t", actions: ["acme/one"], apply: true, fetchImpl });
    expect(results[0]).toMatchObject({ repo: "acme/one", outcome: "created" });
    const org = JSON.parse(String(fetchImpl.calls[1][1]?.body));
    expect([org.username, org.visibility]).toEqual(["acme", "public"]);
    const migrate = JSON.parse(String(fetchImpl.calls[3][1]?.body));
    expect([migrate.repo_owner, migrate.repo_name, migrate.private, migrate.mirror, migrate.clone_addr]).toEqual(["acme", "one", false, true, "https://github.com/acme/one.git"]);
    expect(migrate.auth_token).toBeUndefined();
  });

  it("reports every action of an organization the server refuses", async () => {
    const { mirrorActions } = await load<ActionsModule>("mirror-actions.mjs");
    const fetchImpl = fakeFetch(json(403, {}));
    const results = await mirrorActions({ origin: "https://f.test", token: "t", actions: ["acme/one", "acme/two"], apply: true, fetchImpl });
    expect(results.map((r) => r.outcome)).toEqual(["refused", "refused"]);
    expect(results[0].reason).toContain("403");
  });
});

describe("mirrorRepositories", () => {
  it("refuses an empty mirror left by a failed first sync instead of calling it done", async () => {
    const { mirrorRepositories } = await load<GithubModule>("mirror-github.mjs");
    const fetchImpl = fakeFetch(json(200, { mirror: true, empty: true }), json(200, { mirror: true, empty: false }));
    const results = await mirrorRepositories({ origin: "https://f.test", token: "t", repos: ["acme/a", "acme/b"], owner: "v19", interval: "10m0s", apply: true, fetchImpl });
    expect(results.map((r) => r.outcome)).toEqual(["refused", "exists"]);
    expect(results[0].reason).toContain("first sync failed");
  });
});

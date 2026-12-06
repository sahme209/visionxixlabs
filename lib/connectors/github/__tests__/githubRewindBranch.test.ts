// Synthetic GitHub transport: proves the rewind never rewrites history and refuses before writing.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rewindBranch } from "../githubWriteClient";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
const HEAD = "a".repeat(40), EARLIER = "b".repeat(40), TREE = "c".repeat(40), NEW = "d".repeat(40);
const base = { owner: "acme", repo: "widgets", branch: "v19/add-login", before: "2026-12-06T10:00:00.000Z", installationToken: "synthetic" };

function reads(compare: unknown = { status: "ahead", files: [{ filename: "src/login.ts" }, { filename: "src/new.ts", previous_filename: "src/old.ts" }] }, earlier: unknown = [{ sha: EARLIER }]) {
  fetchMock
    .mockResolvedValueOnce(json(200, { object: { sha: HEAD } }))
    .mockResolvedValueOnce(json(200, earlier))
    .mockResolvedValueOnce(json(200, compare))
    .mockResolvedValueOnce(json(200, { tree: { sha: TREE } }))
    .mockResolvedValueOnce(json(201, { sha: NEW }))
    .mockResolvedValueOnce(json(200, { object: { sha: NEW } }));
}

describe("rewindBranch", () => {
  beforeEach(() => fetchMock.mockReset());

  it("adds a commit with the earlier tree on top of the head and moves the branch forward without force", async () => {
    reads();
    const beforeWrite = vi.fn(async () => undefined);
    const result = await rewindBranch({ ...base, beforeWrite });
    expect(result).toEqual({ ok: true, data: { fromSha: HEAD, toSha: EARLIER, newSha: NEW, files: ["src/login.ts", "src/new.ts", "src/old.ts"] } });
    const urls = fetchMock.mock.calls.map(call => String(call[0]));
    expect(urls[1]).toContain("/repos/acme/widgets/commits?sha=v19%2Fadd-login&until=2026-12-06T10%3A00%3A00.000Z&per_page=1");
    expect(urls[2]).toContain(`/compare/${EARLIER}...${HEAD}`);
    const commit = JSON.parse(fetchMock.mock.calls[4][1].body);
    expect(commit).toMatchObject({ tree: TREE, parents: [HEAD] });
    expect(fetchMock.mock.calls[5][1].method).toBe("PATCH");
    expect(JSON.parse(fetchMock.mock.calls[5][1].body)).toEqual({ sha: NEW, force: false });
    expect(beforeWrite).toHaveBeenCalledTimes(2);
  });

  it("refuses before writing when nothing changed, the point is not on the branch, or there is no earlier commit", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { object: { sha: HEAD } })).mockResolvedValueOnce(json(200, [{ sha: HEAD }]));
    expect(await rewindBranch({ ...base, beforeWrite: vi.fn() })).toEqual({ ok: false, error: "rewind_nothing_to_undo" });
    fetchMock.mockReset(); reads({ status: "diverged", files: [] });
    expect(await rewindBranch({ ...base, beforeWrite: vi.fn() })).toEqual({ ok: false, error: "rewind_point_not_on_branch" });
    fetchMock.mockReset(); reads(undefined, []);
    expect(await rewindBranch({ ...base, beforeWrite: vi.fn() })).toEqual({ ok: false, error: "rewind_no_earlier_commit" });
    expect(fetchMock.mock.calls.every(call => !call[1]?.method || call[1].method === "GET")).toBe(true);
  });

  it("refuses a rewind that would change protected automation files, with no write", async () => {
    reads({ status: "ahead", files: [{ filename: ".github/workflows/deploy.yml" }] });
    const beforeWrite = vi.fn();
    const result = await rewindBranch({ ...base, beforeWrite, refusePath: path => path.startsWith(".github/") });
    expect(result).toEqual({ ok: false, error: "rewind_touches_protected_path" });
    expect(beforeWrite).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("stops without writing when the write authority check fails", async () => {
    reads();
    const result = await rewindBranch({ ...base, beforeWrite: vi.fn(async () => { throw new Error("off"); }) });
    expect(result).toEqual({ ok: false, error: "github_write_authority_unavailable" });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

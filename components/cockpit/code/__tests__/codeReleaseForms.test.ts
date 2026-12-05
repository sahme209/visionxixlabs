/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const nav = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh, replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
import { NewBranchForm, NewTagForm, ReleaseActions, ReleaseForm } from "../CodeHistoryBits";
import { CommitActivityChart, ContributorList, ReleaseList, WeekdayChart } from "../CodeHistoryViews";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const A = "a".repeat(40);

function stubFetch(...replies: Array<{ status?: number; body: unknown }>) {
  const fetchMock = vi.fn(async () => { const next = replies.shift() ?? { body: { ok: true } }; return new Response(JSON.stringify(next.body), { status: next.status ?? 200 }); });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const sent = (fetchMock: ReturnType<typeof stubFetch>, index = 0) => JSON.parse(String((fetchMock.mock.calls[index] as unknown as [string, RequestInit])[1].body));

describe("NewBranchForm", () => {
  it("opens, checks the name as you type and creates from a tag", async () => {
    const fetchMock = stubFetch({ body: { ok: true, sha: A } });
    render(createElement(NewBranchForm, { repository: "acme/api", branches: ["main", "dev"], tags: ["v1.0.0"], defaultFrom: "main" }));
    fireEvent.click(screen.getByRole("button", { name: "New branch" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "bad name" } });
    expect(screen.getByText("Names can't contain spaces.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Create branch" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "release/1.0" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "v1.0.0" } });
    fireEvent.click(screen.getByRole("button", { name: "Create branch" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ repository: "acme/api", action: "create", branch: "release/1.0", from: "v1.0.0" });
  });
  it("shows the server's refusal", async () => {
    stubFetch({ status: 409, body: { ok: false, error: "branch_exists" } });
    render(createElement(NewBranchForm, { repository: "acme/api", branches: ["main"], tags: [], defaultFrom: "main" }));
    fireEvent.click(screen.getByRole("button", { name: "New branch" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "main2" } });
    fireEvent.click(screen.getByRole("button", { name: "Create branch" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already exists/i);
  });
});

describe("NewTagForm", () => {
  it("refuses an existing tag and sends an annotated one", async () => {
    const fetchMock = stubFetch({ body: { ok: true, sha: A } });
    render(createElement(NewTagForm, { repository: "acme/api", branches: ["main"], tags: ["v1.0.0"], defaultTarget: "main" }));
    fireEvent.click(screen.getByRole("button", { name: "New tag" }));
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "v1.0.0" } });
    expect(screen.getByText("A tag with that name already exists.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "v1.1.0" } });
    fireEvent.change(screen.getByLabelText(/Message/), { target: { value: "First minor" } });
    fireEvent.click(screen.getByRole("button", { name: "Create tag" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(sent(fetchMock)).toEqual({ repository: "acme/api", tag: "v1.1.0", target: "main", message: "First minor" });
  });
});

describe("ReleaseForm", () => {
  it("generates notes, then publishes and returns to the releases list", async () => {
    const fetchMock = stubFetch({ body: { ok: true, notes: "## What's changed\n\n- Fix by @lee in #3", previousTag: "v1.0.0" } }, { body: { ok: true, id: 9 } });
    render(createElement(ReleaseForm, { repository: "acme/api", branches: ["main", "dev"], tags: ["v1.0.0"], defaultBranch: "main", releasesHref: "/control/code/acme/api/releases" }));
    const publish = screen.getByRole("button", { name: "Publish release" }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "v1.1.0" } });
    expect(screen.getByLabelText("New tag at the tip of")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Generate release notes" }));
    await screen.findByText(/Pull requests merged into main since v1.0.0/);
    expect((screen.getByLabelText("Notes (Markdown)") as HTMLTextAreaElement).value).toContain("- Fix by @lee in #3");
    expect(sent(fetchMock)).toEqual({ repository: "acme/api", action: "notes", tag: "v1.1.0", target: "main", prerelease: true });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "One point one" } });
    fireEvent.click(publish);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/control/code/acme/api/releases"));
    expect(sent(fetchMock, 1)).toMatchObject({ action: "create", tag: "v1.1.0", target: "main", name: "One point one", draft: false, prerelease: true });
  });
  it("uses an existing tag as it is and saves a draft", async () => {
    const fetchMock = stubFetch({ body: { ok: true, id: 3 } });
    render(createElement(ReleaseForm, { repository: "acme/api", branches: ["main"], tags: ["v1.0.0"], defaultBranch: "main", releasesHref: "/r" }));
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "v1.0.0" } });
    expect(screen.getByText(/Existing tag: the release uses it as it is/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/r"));
    expect(sent(fetchMock)).toMatchObject({ tag: "v1.0.0", draft: true });
  });
  it("shows a refusal from the server", async () => {
    stubFetch({ status: 409, body: { ok: false, error: "release_exists" } });
    render(createElement(ReleaseForm, { repository: "acme/api", branches: ["main"], tags: [], defaultBranch: "main", releasesHref: "/r" }));
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "v2" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish release" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();
  });
});

describe("ReleaseActions", () => {
  it("publishes a draft and confirms before deleting", async () => {
    const fetchMock = stubFetch({ body: { ok: true } }, { body: { ok: true } });
    render(createElement(ReleaseActions, { repository: "acme/api", id: 5, tag: "v1.1.0", draft: true }));
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(sent(fetchMock)).toEqual({ repository: "acme/api", action: "publish", id: 5 });
    fireEvent.click(screen.getByRole("button", { name: "Delete release v1.1.0" }));
    expect(screen.getByText("Delete release v1.1.0? The tag stays.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(2));
    expect(sent(fetchMock, 1)).toEqual({ repository: "acme/api", action: "delete", id: 5 });
  });
});

describe("ReleaseList editing", () => {
  it("links each release to the comparison with the previous one and shows actions only to editors", () => {
    const rel = (id: number, tag: string, over = {}) => ({ id, tag, name: tag, body: "", draft: false, prerelease: false, createdAt: null, publishedAt: "2026-12-01T00:00:00Z", author: "lee", target: "main", assets: [], ...over });
    const props = { owner: "acme", name: "api", now: new Date("2026-12-05T00:00:00Z"), tags: [], releases: [rel(3, "v1.2.0"), rel(2, "v1.1.0", { draft: true }), rel(1, "v1.0.0")] };
    render(createElement(ReleaseList, { ...props, canEdit: true } as never));
    expect(screen.getAllByText("Compare with v1.0.0", { exact: false })[0].closest("a")?.getAttribute("href")).toBe("/control/code/acme/api/compare?base=v1.0.0&head=v1.2.0");
    expect(screen.getAllByRole("button", { name: /Delete release/ })).toHaveLength(3);
    cleanup();
    render(createElement(ReleaseList, props as never));
    expect(screen.queryByRole("button", { name: /Delete release/ })).toBeNull();
  });
});

describe("activity charts", () => {
  const weeks = ["2026-11-16", "2026-11-23", "2026-11-30"];
  it("labels every week, the total and the peak", () => {
    render(createElement(CommitActivityChart, { weeks, weekly: [1, 4, 0] }));
    expect(screen.getByText("5 in the last 3 weeks")).toBeTruthy();
    expect(screen.getByLabelText("Week of Nov 23: 4 commits")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
  it("shows weekday counts and ranks contributors", () => {
    render(createElement(WeekdayChart, { byWeekday: [3, 0, 0, 0, 1, 0, 0] }));
    expect(screen.getByLabelText("3 commits on Mon")).toBeTruthy();
    cleanup();
    render(createElement(ContributorList, { weeks, contributors: [
      { key: "lee", login: "lee", name: "Lee Kim", commits: 4, additions: 1200, deletions: 30, firstAt: "2026-11-17T00:00:00.000Z", lastAt: "2026-12-01T00:00:00.000Z", weekly: [1, 3, 0] },
      { key: "ana", login: null, name: "Ana", commits: 1, additions: 2, deletions: 0, firstAt: null, lastAt: null, weekly: [0, 0, 1] },
    ] }));
    const rows = screen.getAllByRole("row");
    expect(rows[1].textContent).toContain("#1Lee Kim@lee4+1,200 −30");
    expect(rows[1].textContent).toContain("2026-11-17 → 2026-12-01");
    expect(rows[2].textContent).toContain("—");
    expect(screen.getByLabelText("4 commits in the last 3 weeks")).toBeTruthy();
  });
});

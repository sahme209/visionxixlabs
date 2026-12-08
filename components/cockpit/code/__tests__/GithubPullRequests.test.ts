/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

const fixture = vi.hoisted(() => ({ repositories: [] as unknown[] | null }));
vi.mock("@/lib/connectors/github/githubPullActions", () => ({ listGithubPullsForV19: async () => { if (!fixture.repositories) throw Error("down"); return { repositories: fixture.repositories }; } }));
vi.mock("@/components/cockpit/EmptyFigure", () => ({ EmptyFigure: () => null }));

import { GithubPullRequests, type PullCheckFilter } from "../GithubPullRequests";

const PullsPage = (filter?: PullCheckFilter) => GithubPullRequests({ organizationId: "org-1", filter });

const pull = (number: number, mergeCheck: string | null) => ({ number, title: `Change ${number}`, author: "dana", targetBranch: "main", draft: false, mergeCheck });
afterEach(cleanup);

it("counts open pull requests by merge check and links each count to its filter", async () => {
  fixture.repositories = [{ repository: "acme/checkout", ok: true, pulls: [pull(1, "success"), pull(2, "failure"), pull(3, "pending"), pull(4, null)] }];
  render(await PullsPage());
  const summary = within(screen.getByRole("navigation", { name: "Open pull requests by merge check" }));
  expect(summary.getByRole("link", { name: /Open pull requests\s*4/ }).getAttribute("aria-current")).toBe("true");
  expect(summary.getByRole("link", { name: /Blocked by a rule\s*1/ }).getAttribute("href")).toBe("/control/code?source=github&check=failure");
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
});

it("shows only the pull requests behind the chosen count", async () => {
  fixture.repositories = [{ repository: "acme/checkout", ok: true, pulls: [pull(1, "success"), pull(2, "failure")] }, { repository: "acme/web", ok: true, pulls: [pull(3, "success")] }];
  render(await PullsPage("failure"));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("Change 2")).toBeTruthy();
  expect(screen.getByText("No pull requests match this filter.")).toBeTruthy();
  expect(screen.getByRole("link", { name: /Open pull requests\s*3/ }).getAttribute("aria-current")).toBeNull();
});

it("offers the connection step when no repository is connected, and a retry when GitHub can't be read", async () => {
  fixture.repositories = [];
  render(await PullsPage());
  expect(screen.getByRole("link", { name: "Connect GitHub" }).getAttribute("href")).toBe("/control/integrations");
  cleanup();
  fixture.repositories = null;
  render(await PullsPage());
  expect(within(screen.getByRole("alert")).getByRole("link", { name: "Try again" })).toBeTruthy();
});

it("keeps old /control/pulls links working by redirecting to Code with the same filter", async () => {
  vi.resetModules();
  vi.doMock("next/navigation", () => ({ redirect: (url: string) => { throw Error(url); } }));
  const { default: OldPullsPage } = await import("@/app/control/pulls/page");
  await expect(OldPullsPage({ searchParams: Promise.resolve({ check: "pending" }) })).rejects.toThrow("/control/code?source=github&check=pending");
  await expect(OldPullsPage({ searchParams: Promise.resolve({ check: "nonsense" }) })).rejects.toThrow(/^\/control\/code\?source=github$/);
});

it("orders each repository's pull requests by what needs someone and says the next step", async () => {
  fixture.repositories = [{ repository: "acme/checkout", ok: true, pulls: [pull(1, "pending"), { ...pull(2, "success"), draft: true }, pull(3, "success"), { ...pull(4, "success"), tests: "failed" }, pull(5, "failure")] }];
  render(await PullsPage());
  const items = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
  expect(items.map((text) => /Change (\d)/.exec(text)![1])).toEqual(["4", "5", "3", "1", "2"]);
  expect(items[0]).toMatch(/Read why the tests failed/);
  expect(items[2]).toMatch(/Review and merge/);
  expect(items[4]).toMatch(/Draft, not ready for review/);
});

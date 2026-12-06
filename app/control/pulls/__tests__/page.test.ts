/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

const fixture = vi.hoisted(() => ({ repositories: [] as unknown[] | null }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(url); } }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => ({ isAuthenticated: true, organizationId: "org-1", roles: ["owner"] }) }));
vi.mock("@/lib/connectors/github/githubPullActions", () => ({ listGithubPullsForV19: async () => { if (!fixture.repositories) throw Error("down"); return { repositories: fixture.repositories }; } }));
vi.mock("@/components/cockpit/EmptyFigure", () => ({ EmptyFigure: () => null }));

import PullsPage from "../page";

const pull = (number: number, mergeCheck: string | null) => ({ number, title: `Change ${number}`, author: "dana", targetBranch: "main", draft: false, mergeCheck });
afterEach(cleanup);

it("counts open pull requests by merge check and links each count to its filter", async () => {
  fixture.repositories = [{ repository: "acme/checkout", ok: true, pulls: [pull(1, "success"), pull(2, "failure"), pull(3, "pending"), pull(4, null)] }];
  render(await PullsPage({ searchParams: Promise.resolve({}) }));
  const summary = within(screen.getByRole("navigation", { name: "Open pull requests by merge check" }));
  expect(summary.getByRole("link", { name: /Open pull requests\s*4/ }).getAttribute("aria-current")).toBe("true");
  expect(summary.getByRole("link", { name: /Blocked by a rule\s*1/ }).getAttribute("href")).toBe("/control/pulls?check=failure");
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
});

it("shows only the pull requests behind the chosen count", async () => {
  fixture.repositories = [{ repository: "acme/checkout", ok: true, pulls: [pull(1, "success"), pull(2, "failure")] }, { repository: "acme/web", ok: true, pulls: [pull(3, "success")] }];
  render(await PullsPage({ searchParams: Promise.resolve({ check: "failure" }) }));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("Change 2")).toBeTruthy();
  expect(screen.getByText("No pull requests match this filter.")).toBeTruthy();
  expect(screen.getByRole("link", { name: /Open pull requests\s*3/ }).getAttribute("aria-current")).toBeNull();
});

it("offers the connection step when no repository is connected, and a retry when GitHub can't be read", async () => {
  fixture.repositories = [];
  render(await PullsPage({ searchParams: Promise.resolve({}) }));
  expect(screen.getByRole("link", { name: "Connect GitHub" }).getAttribute("href")).toBe("/control/integrations");
  cleanup();
  fixture.repositories = null;
  render(await PullsPage({ searchParams: Promise.resolve({}) }));
  expect(within(screen.getByRole("alert")).getByRole("link", { name: "Try again" })).toBeTruthy();
});

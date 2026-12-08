// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import StartPage from "../page";
import { START_JOURNEY, START_MINUTES_TO_FIRST_DEPLOY } from "@/lib/onboarding/startJourney";
import { FIRST_DEPLOY_STEP_MINUTES } from "@/lib/onboarding/firstDeploySteps";

afterEach(cleanup);

describe("/start", () => {
  it("quotes the same set-up minutes as the in-app checklist", () => {
    const setup = START_JOURNEY.find((s) => s.id === "setup")!;
    expect(setup.minutes).toBe(Object.values(FIRST_DEPLOY_STEP_MINUTES).reduce((a, b) => a + b, 0));
    expect(START_MINUTES_TO_FIRST_DEPLOY).toBeLessThanOrEqual(10);
  });

  it("leads with the download, offers the sandbox and sign-in, and lists every step in order", async () => {
    render(await StartPage({}));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("about ten minutes");
    expect(screen.getAllByRole("link", { name: "Download V19" })[0].getAttribute("href")).toBe("/download");
    expect(screen.getByRole("link", { name: "Try it first, no install" }).getAttribute("href")).toBe("/demo/first-deploy");
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/auth/signin");
    const titles = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles.slice(0, START_JOURNEY.length)).toEqual(START_JOURNEY.map((s) => s.title));
    expect(screen.getByRole("link", { name: "Run the free check" }).getAttribute("href")).toBe("/check");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("explains app-only account creation when a browser sign-up link sent the visitor here", async () => {
    render(await StartPage({ searchParams: Promise.resolve({ from: "/auth/signup" }) }));
    expect(screen.getByRole("status").textContent).toContain("Accounts are created from the V19 app");
  });
});

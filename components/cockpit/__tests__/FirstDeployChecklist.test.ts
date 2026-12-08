// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FirstDeployChecklist } from "../FirstDeployChecklist";
import { firstDeploySteps } from "@/lib/onboarding/firstDeploySteps";

afterEach(cleanup);

describe("Overview Get set up", () => {
  it("leads with the one next step as the only primary action, with progress and time left", () => {
    const steps = firstDeploySteps({ sourceConnections: 1, environments: 0, deployments: 0, approvers: 1 });
    const { container } = render(createElement(FirstDeployChecklist, { steps, sampleDone: false }));
    expect(screen.getByText(/1 of 4 done · about 5 min left/)).toBeTruthy();
    expect(screen.getByText(/Next · step 2 of 4/)).toBeTruthy();
    const primaries = container.querySelectorAll(".cockpit-btn-primary");
    expect(primaries).toHaveLength(1);
    expect(primaries[0].textContent).toBe("Create environments");
    expect(primaries[0].getAttribute("href")).toBe("/control/setup#environments");
    const rail = screen.getByRole("list", { name: "Setup steps" });
    expect(within(rail).getByText(/Connect GitHub/).textContent).toMatch(/done/);
    expect(rail.querySelector('[aria-current="step"]')?.textContent).toMatch(/Create environments/);
    // The sample deploy stays available as a secondary choice.
    expect(screen.getByRole("link", { name: "Try the sample deploy" }).className).not.toMatch(/primary/);
  });
  it("offers to run the sample again once it is done", () => {
    render(createElement(FirstDeployChecklist, { steps: firstDeploySteps({ sourceConnections: 0, environments: 0, deployments: 0, approvers: 1 }), sampleDone: true }));
    expect(screen.getByRole("link", { name: "Run it again" })).toBeTruthy();
    expect(screen.getByText("Sample deploy done.")).toBeTruthy();
  });
});

/** @vitest-environment jsdom */
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SampleFirstDeploy } from "../SampleFirstDeploy";

beforeEach(() => { window.sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const click = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
async function runTicks() { for (let i = 0; i < 6; i++) await act(async () => { vi.advanceTimersByTime(800); }); }

describe("SampleFirstDeploy", () => {
  it("walks one approved, audited sample deploy and reports the receipt once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onComplete = vi.fn();
    render(createElement(SampleFirstDeploy, { onComplete, next: createElement("p", null, "Now do it for real") }));
    await screen.findByText(/Step 1 of 6$/);
    expect(screen.getByText("Sample data")).toBeTruthy();

    click(/Deploy v2\.4\.0 to staging/);
    await runTicks();
    await screen.findByText(/Step 2 of 6$/);
    click(/Request production/);
    await screen.findByText(/Step 3 of 6$/);
    click(/Approve my own request/);
    await waitFor(() => expect(screen.getAllByRole("status").some((n) => /Refused\. You requested this deploy/.test(n.textContent ?? ""))).toBe(true));
    expect(screen.getByText(/Step 4 of 6$/)).toBeTruthy();
    click(/Approve as Priya Shah/);
    await runTicks();
    await screen.findByText(/Step 6 of 6$/);

    await screen.findByRole("heading", { name: "Receipt" });
    // The payoff is one click away and takes focus, so it is never lost below the fold.
    click(/See the receipt/);
    expect(document.activeElement?.id).toBe("sample-receipt");
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(onComplete.mock.calls[0][0]).toMatch(/^[0-9a-f]{64}$/);
    expect(screen.getByText(/Nothing was deployed/)).toBeTruthy();
    expect(screen.getByText("Now do it for real")).toBeTruthy();

    click(/Verify the chain/);
    await screen.findByText(/Verified: all \d+ events chain to the head hash/);
    expect(screen.getByRole("list", { name: "Evidence in this receipt" }).textContent).toMatch(/Separation of duties/);

    click(/Tamper with the record/);
    await screen.findByText(/Tampered copy: Event #\d+ now says Alex Rivera approved his own release/);
    click(/Verify the chain/);
    await screen.findByText(/Caught: the chain does not verify at event #\d+/);
    click(/Restore the original/);
    click(/Verify the chain/);
    await screen.findByText(/Verified: all \d+ events chain/);
  });

  it("runs the bad-release scenario to an automatic rollback, using the N key", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onComplete = vi.fn();
    render(createElement(SampleFirstDeploy, { onComplete }));
    await screen.findByText(/Step 1 of 6$/);
    click(/Bad release, caught/);
    await screen.findByText(/Bad release, caught · Step 1 of 6/);
    const press = () => fireEvent.keyDown(window, { key: "n" });
    press(); await runTicks();
    await screen.findByText(/Step 2 of 6$/); press();
    await screen.findByText(/Step 3 of 6$/); press();
    await screen.findByText(/Step 4 of 6$/); press();
    await runTicks();
    await screen.findByText("Caught and rolled back");
    await screen.findByText(/Rolled back: production runs v2\.3\.0/);
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{64}$/), "bad_release"));
    expect(screen.getByRole("button", { name: /Bad release, caught/ }).textContent).toMatch(/Done/);
  });

  it("offers a download only where the host allows it", async () => {
    render(createElement(SampleFirstDeploy, {}));
    await screen.findByText(/Step 1 of 6$/);
    expect(screen.queryByText("Download receipt")).toBeNull();
  });
});

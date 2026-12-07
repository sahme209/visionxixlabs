// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RoiCalculator } from "../RoiCalculator";

afterEach(cleanup);

describe("estimate calculator on phones", () => {
  it("shows one group of figures at a time and keeps edits when switching", () => {
    const { container } = render(createElement(RoiCalculator));
    const shown = () => [...container.querySelectorAll(".roi-groups > fieldset")].map((f) => f.getAttribute("data-current"));
    expect(shown()).toEqual(["true", "false"]);
    const hours = container.querySelector("#roi-hoursPerOutage") as HTMLInputElement;
    fireEvent.change(hours, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Change board" }));
    expect(shown()).toEqual(["false", "true"]);
    expect(screen.getByRole("button", { name: "Change board" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Outages" }));
    expect((container.querySelector("#roi-hoursPerOutage") as HTMLInputElement).value).toBe("5");
    // Reset stays reachable whichever group is showing.
    fireEvent.click(screen.getByRole("button", { name: "Reset to example figures" }));
    expect((container.querySelector("#roi-hoursPerOutage") as HTMLInputElement).value).not.toBe("5");
  });
});

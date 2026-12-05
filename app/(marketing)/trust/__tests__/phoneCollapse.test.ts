// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PhoneCollapse } from "../PhoneCollapse";

afterEach(() => { cleanup(); window.location.hash = ""; });

const list = (n: number) => createElement("ul", { className: "phone-collapse-items" }, Array.from({ length: n }, (_, i) => createElement("li", { key: i, id: `item-${i}` }, `Item ${i}`)));

describe("PhoneCollapse", () => {
  it("keeps every item in the page and toggles with an expanded state", () => {
    const { container } = render(createElement(PhoneCollapse, { total: 9, noun: "answers", limit: 4, children: list(9) }));
    expect(container.querySelectorAll("li")).toHaveLength(9);
    const wrap = container.querySelector(".phone-collapse")!;
    expect(wrap.getAttribute("data-open")).toBe("false");
    const btn = screen.getByRole("button", { name: "Show all 9 answers" });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(btn);
    expect(wrap.getAttribute("data-open")).toBe("true");
    expect(screen.getByRole("button", { name: "Show fewer answers" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("shows no button when nothing is hidden", () => {
    render(createElement(PhoneCollapse, { total: 3, noun: "items", limit: 4, children: list(3) }));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens itself when the URL points at a hidden item and scrolls to it", async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      window.location.hash = "#item-7";
      const { container } = render(createElement(PhoneCollapse, { total: 9, noun: "items", limit: 4, children: list(9) }));
      expect(container.querySelector(".phone-collapse")!.getAttribute("data-open")).toBe("true");
      await vi.waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: "start" }));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("drops a pending scroll when it unmounts first", async () => {
    window.location.hash = "#item-7";
    const { unmount } = render(createElement(PhoneCollapse, { total: 9, noun: "items", limit: 4, children: list(9) }));
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  it("hides items only on phones, never in print or on desktop", () => {
    const css = readFileSync("app/(marketing)/trust/phone-collapse.css", "utf8");
    const hideRules = css.split("@media").filter((b) => b.includes("display: none") && b.includes("nth-child"));
    expect(hideRules.length).toBe(1);
    expect(hideRules[0]).toContain("(max-width: 767px)");
  });
});

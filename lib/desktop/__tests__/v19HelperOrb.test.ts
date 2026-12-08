// @vitest-environment jsdom
import { createElement, createRef } from "react";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { V19HelperOrb } from "../../../desktop/src/components/V19HelperOrb";

afterEach(cleanup);

describe("V19 AI launcher orb", () => {
  it("is one button named for the page, with the dial hidden from assistive tech", () => {
    const onOpen = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(createElement(V19HelperOrb, { name: "V19 AI", pageLabel: "Deployments", onOpen, ref }));
    const button = screen.getByRole("button", { name: "Ask V19 AI about Deployments" });
    expect(ref.current).toBe(button);
    expect(button.querySelector(".v19-orb-dial")?.getAttribute("aria-hidden")).toBe("true");
    expect(button.textContent).toContain("Ready");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("uses no React hooks, so the cockpit can import it across the desktop package", () => {
    const source = readFileSync("desktop/src/components/V19HelperOrb.tsx", "utf8");
    expect(source).not.toMatch(/\buse[A-Z]\w*\(/);
    expect(source).not.toMatch(/import \{[^}]*\} from "react"/);
  });

  it("keeps cool light only and stays still with reduced motion", () => {
    const css = readFileSync("desktop/src/components/V19HelperOrb.css", "utf8");
    expect(css.replace(/\/\*[^]*?\*\//g, "")).not.toMatch(/amber|orange|#f59e0b|#fbbf24|251 191 36|245 158 11/i);
    const still = css.slice(css.indexOf("prefers-reduced-motion"));
    for (const part of [".v19-orb-sweep", ".v19-orb-inner", ".v19-orb-light", ".v19-orb-dial::after", ".v19-orb-label"]) expect(still).toContain(part);
  });

  it("is the launcher on both desktop and cockpit", () => {
    for (const file of ["desktop/src/components/V19Helper.tsx", "components/cockpit/V19Helper.tsx"]) {
      const source = readFileSync(file, "utf8");
      expect(source).toContain("<V19HelperOrb ref={launcher}");
      expect(source).not.toContain("v19-helper-launcher");
    }
  });
});

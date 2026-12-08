// @vitest-environment jsdom
import { createElement, createRef } from "react";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { V19HelperOrb, focusV19HelperLauncher } from "../../../desktop/src/components/V19HelperOrb";
import { dockV19HelperPanel, undockV19HelperPanel } from "../../../desktop/src/components/v19HelperDock";
import { V19_AI_SLOT_DEFAULT } from "../../ai/v19ai/v19AiModelSlot";

afterEach(() => { cleanup(); undockV19HelperPanel(); });

describe("V19 AI launcher", () => {
  it("is one toggle button named for the page, with the dial hidden from assistive tech", () => {
    const onToggle = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    const { rerender } = render(createElement(V19HelperOrb, { name: "V19 AI", pageLabel: "Deployments", open: false, onToggle, ref }));
    const button = screen.getByRole("button", { name: "Ask V19 AI about Deployments" });
    expect(ref.current).toBe(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.querySelector(".v19-orb-dial")?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(createElement(V19HelperOrb, { name: "V19 AI", pageLabel: "Deployments", open: true, onToggle, ref }));
    expect(screen.getByRole("button", { name: "Close V19 AI" }).getAttribute("aria-controls")).toBe("v19-helper-panel");
    button.blur();
    focusV19HelperLauncher();
    expect(document.activeElement).toBe(button);
  });

  it("uses no React hooks, so the cockpit can import it across the desktop package", () => {
    for (const file of ["desktop/src/components/V19HelperOrb.tsx", "desktop/src/components/v19HelperDock.ts"]) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/\buse[A-Z]\w*\(/);
      expect(source).not.toMatch(/import \{[^}]*\} from "react"/);
    }
  });

  it("keeps cool light only and stays still with reduced motion", () => {
    const css = readFileSync("desktop/src/components/V19HelperOrb.css", "utf8");
    expect(css.replace(/\/\*[^]*?\*\//g, "")).not.toMatch(/amber|orange|#f59e0b|#fbbf24|251 191 36|245 158 11/i);
    const still = css.slice(css.indexOf("prefers-reduced-motion"));
    for (const part of [".v19-orb-sweep", ".v19-orb-inner", ".v19-orb-light", ".v19-orb-dial::after"]) expect(still).toContain(part);
  });

  it("lives in the top bar on both surfaces and never floats over the page", () => {
    const css = readFileSync("desktop/src/components/V19HelperOrb.css", "utf8");
    expect(css).not.toMatch(/position:\s*fixed/);
    expect(readFileSync("desktop/src/components/TopBar.tsx", "utf8")).toContain("<V19HelperOrb ");
    expect(readFileSync("components/cockpit/CockpitShell.tsx", "utf8")).toContain("<V19HelperOrb ");
    for (const file of ["desktop/src/components/V19Helper.tsx", "components/cockpit/V19Helper.tsx"]) {
      expect(readFileSync(file, "utf8")).not.toContain("<V19HelperOrb");
    }
  });
});

describe("V19 AI panel dock", () => {
  it("starts under the top bar and makes the page step aside while open", () => {
    const bar = document.createElement("header");
    bar.className = "workspace-topbar";
    bar.getBoundingClientRect = () => ({ bottom: 92 } as DOMRect);
    document.body.append(bar);
    dockV19HelperPanel(".workspace-topbar");
    expect(document.documentElement.hasAttribute("data-v19-helper-open")).toBe(true);
    expect(document.documentElement.style.getPropertyValue("--v19-helper-top")).toBe("100px");
    undockV19HelperPanel();
    expect(document.documentElement.hasAttribute("data-v19-helper-open")).toBe(false);
    bar.remove();
    const css = readFileSync("desktop/src/components/V19Helper.css", "utf8");
    expect(css).toContain(":root[data-v19-helper-open] #studio-workspace-content");
    expect(css).toContain(":root[data-v19-helper-open] #cockpit-content");
  });

  it("one-click setup downloads only V19's own model", () => {
    const rust = readFileSync("desktop/src-tauri/src/local_model.rs", "utf8");
    expect(rust).toContain(`const V19_AI_BASE_MODEL: &str = "${V19_AI_SLOT_DEFAULT.baseModel}";`);
    expect(rust).toContain(`const V19_AI_SLOT: &str = "v19-ai";`);
    expect(readFileSync("desktop/src-tauri/src/main.rs", "utf8")).toContain("local_model::local_model_install");
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { installHoverTips, placeTip, tipText, TIP_MAX_CHARS } from "../hoverTips";

describe("placeTip", () => {
  const viewport = { width: 1000, height: 800 };
  it("centres the tip above the target", () => {
    expect(placeTip({ left: 400, top: 300, width: 100, height: 20 }, { width: 60, height: 30 }, viewport)).toEqual({ left: 420, top: 262, side: "top" });
  });
  it("flips below when there is no room above", () => {
    expect(placeTip({ left: 400, top: 10, width: 100, height: 20 }, { width: 60, height: 30 }, viewport)).toMatchObject({ top: 38, side: "bottom" });
  });
  it("stays inside the window at both edges", () => {
    expect(placeTip({ left: 0, top: 300, width: 10, height: 10 }, { width: 200, height: 30 }, viewport).left).toBe(8);
    expect(placeTip({ left: 990, top: 300, width: 10, height: 10 }, { width: 200, height: 30 }, viewport).left).toBe(792);
  });
});

describe("tipText", () => {
  it("returns null for nothing and trims the rest", () => {
    expect(tipText(null)).toBeNull();
    expect(tipText("   ")).toBeNull();
    expect(tipText("  Fit to view ")).toBe("Fit to view");
  });
  it("caps very long text", () => {
    expect(tipText("x".repeat(TIP_MAX_CHARS + 50))).toHaveLength(TIP_MAX_CHARS);
  });
});

describe("installHoverTips", () => {
  let stop: () => void;
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = `<button id="a" title="Zoom in">+</button><button id="b" title="Zoom out">−</button><p id="c">plain</p><div data-no-tip><i id="d" title="quiet">i</i></div>`; stop = installHoverTips(document); });
  afterEach(() => { stop(); vi.useRealTimers(); document.body.innerHTML = ""; });
  const over = (id: string) => document.getElementById(id)!.dispatchEvent(new Event("pointerover", { bubbles: true }));
  const tip = () => document.querySelector(".v19-tip");

  it("shows the title after a short pause and holds the native tooltip back", () => {
    over("a");
    expect(tip()).toBeNull();
    expect(document.getElementById("a")!.hasAttribute("title")).toBe(false);
    vi.advanceTimersByTime(400);
    expect(tip()?.textContent).toBe("Zoom in");
    expect(tip()?.getAttribute("role")).toBe("tooltip");
    expect(document.getElementById("a")!.getAttribute("aria-describedby")).toBe("v19-tip");
  });
  it("puts the title back when the pointer leaves", () => {
    over("a"); vi.advanceTimersByTime(400);
    document.getElementById("a")!.dispatchEvent(new Event("pointerout", { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(tip()).toBeNull();
    expect(document.getElementById("a")!.getAttribute("title")).toBe("Zoom in");
    expect(document.getElementById("a")!.hasAttribute("aria-describedby")).toBe(false);
  });
  it("stays while the pointer rests on the tip itself", () => {
    over("a"); vi.advanceTimersByTime(400);
    document.getElementById("a")!.dispatchEvent(new Event("pointerout", { bubbles: true }));
    tip()!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    vi.advanceTimersByTime(1000);
    expect(tip()?.textContent).toBe("Zoom in");
    tip()!.dispatchEvent(new Event("pointerout", { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(tip()).toBeNull();
  });
  it("follows to the next element without the pause", () => {
    over("a"); vi.advanceTimersByTime(400);
    over("b"); vi.advanceTimersByTime(1);
    expect(tip()?.textContent).toBe("Zoom out");
    expect(document.getElementById("a")!.getAttribute("title")).toBe("Zoom in");
  });
  it("leaves on Escape and on a click", () => {
    over("a"); vi.advanceTimersByTime(400);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(tip()).toBeNull();
    over("b"); vi.advanceTimersByTime(400);
    document.getElementById("b")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(tip()).toBeNull();
  });
  it("does not come back after a click until the pointer moves (the page redraws under a resting pointer)", () => {
    const at = (id: string, type: string, x: number) => document.getElementById(id)!.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 20 }));
    at("b", "pointerover", 50); vi.advanceTimersByTime(400);
    at("b", "pointerdown", 50);
    at("c", "pointerover", 51); at("b", "pointerover", 50); vi.advanceTimersByTime(1000);
    expect(tip()).toBeNull();
    expect(document.getElementById("b")!.getAttribute("title")).toBe("Zoom out");
    at("b", "pointerover", 70); vi.advanceTimersByTime(400);
    expect(tip()?.textContent).toBe("Zoom out");
  });
  it("shows nothing for plain text or inside data-no-tip", () => {
    over("c"); over("d"); vi.advanceTimersByTime(1000);
    expect(tip()).toBeNull();
    expect(document.getElementById("d")!.getAttribute("title")).toBe("quiet");
  });
  it("stopping restores everything and a second install is a no-op while one runs", () => {
    expect(document.documentElement.hasAttribute("data-hover-tips")).toBe(true);
    installHoverTips(document)();
    over("a"); vi.advanceTimersByTime(400);
    stop();
    expect(tip()).toBeNull();
    expect(document.getElementById("a")!.getAttribute("title")).toBe("Zoom in");
    expect(document.documentElement.hasAttribute("data-hover-tips")).toBe(false);
  });
});

describe("both apps style and start the tips", () => {
  it.each(["components/cockpit/cockpit.css", "desktop/src/styles/craft.css"])("%s has the .v19-tip style", (file) => {
    expect(readFileSync(file, "utf8")).toMatch(/\.v19-tip \{[^}]*position: fixed/);
  });
  it("the cockpit shell and the desktop entry install them", () => {
    expect(readFileSync("components/cockpit/CockpitShell.tsx", "utf8")).toContain("installHoverTips");
    expect(readFileSync("desktop/src/main.tsx", "utf8")).toContain("installHoverTips");
  });
});

describe("what else speaks on hover", () => {
  let stop: () => void;
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = `<span id="img" role="img" aria-label="1 of 2 approvals"><i id="in"></i></span><button id="icon" aria-label="Refresh"><svg></svg></button><button id="word" aria-label="Open the list">Open</button><i id="pip" data-tip="No approval is asked"></i>`; stop = installHoverTips(document); });
  afterEach(() => { stop(); vi.useRealTimers(); document.body.innerHTML = ""; });
  const tipFor = (id: string) => { document.getElementById(id)!.dispatchEvent(new Event("pointerover", { bubbles: true })); vi.advanceTimersByTime(700); const text = document.querySelector(".v19-tip")?.textContent ?? null; document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); vi.advanceTimersByTime(700); return text; };
  it("a drawing with a label, also from inside it", () => { expect(tipFor("img")).toBe("1 of 2 approvals"); expect(tipFor("in")).toBe("1 of 2 approvals"); });
  it("an icon-only button, but not a button that already shows words", () => { expect(tipFor("icon")).toBe("Refresh"); expect(tipFor("word")).toBeNull(); });
  it("an explicit data-tip", () => { expect(tipFor("pip")).toBe("No approval is asked"); });
});

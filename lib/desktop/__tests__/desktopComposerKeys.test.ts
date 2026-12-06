// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { lastSentRequest, shouldTypeIntoComposer, takesKeyboard } from "../../../desktop/src/lib/composerKeys";

const key = (k: string, extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing: boolean; defaultPrevented: boolean }> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...extra });

describe("composer conveniences", () => {
  it("sends a typed character to the message box only when nothing else takes the keyboard", () => {
    document.body.innerHTML = `<button id="b">Go</button><input id="i"/><div role="dialog"><button id="d">x</button></div><div role="menu"><button id="m">m</button></div><div contenteditable="true" id="c"></div>`;
    const el = (id: string) => document.getElementById(id);
    expect(shouldTypeIntoComposer(key("a"), null)).toBe(true);
    expect(shouldTypeIntoComposer(key("A"), el("b"))).toBe(true);
    expect(shouldTypeIntoComposer(key("é"), el("b"))).toBe(true);
    expect(shouldTypeIntoComposer(key("a"), el("i"))).toBe(false);
    expect(shouldTypeIntoComposer(key("a"), el("d"))).toBe(false);
    expect(shouldTypeIntoComposer(key("a"), el("m"))).toBe(false);
    expect(shouldTypeIntoComposer(key("a"), el("c"))).toBe(false);
    expect(shouldTypeIntoComposer(key(" "), el("b"))).toBe(false);
    expect(shouldTypeIntoComposer(key("Enter"), null)).toBe(false);
    expect(shouldTypeIntoComposer(key("k", { metaKey: true }), null)).toBe(false);
    expect(shouldTypeIntoComposer(key("k", { ctrlKey: true }), null)).toBe(false);
    expect(shouldTypeIntoComposer(key("a", { isComposing: true }), null)).toBe(false);
    expect(shouldTypeIntoComposer(key("a", { defaultPrevented: true }), null)).toBe(false);
    expect(takesKeyboard(null)).toBe(false);
  });

  it("finds the last request the person sent", () => {
    expect(lastSentRequest([{ role: "user", content: "first" }, { role: "assistant", content: "ok" }, { role: "user", content: "deploy it" }, { role: "tool_result", content: "{}" }])).toBe("deploy it");
    expect(lastSentRequest([{ role: "assistant", content: "hi" }, { role: "user", content: "  " }])).toBeNull();
    expect(lastSentRequest([])).toBeNull();
  });
});

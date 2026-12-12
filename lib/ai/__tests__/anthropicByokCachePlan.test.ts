import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { anthropicCachePlan, CACHE_CUT_MARKERS, CACHE_PIECE_CHARS } from "../anthropicByokCachePlan";

const framing = "You are the V19 Agent." + "x".repeat(3000);
const settings = "\n\nCurrent operation mode:\nbuild";
const convo = (n: number) => "\n\nConversation so far:\n" + "y".repeat(n) + "\n\nDecide the next step.";

describe("anthropicCachePlan", () => {
  it("keeps the prompt byte for byte", () => {
    for (const p of [framing + settings + convo(20_000), "plain question", "", framing + settings]) {
      expect(anthropicCachePlan(p).map(b => b.text).join("")).toBe(p);
    }
  });
  it("marks framing, settings and the last full conversation piece, never the moving tail", () => {
    const plan = anthropicCachePlan(framing + settings + convo(20_000));
    expect(plan[0]).toEqual({ text: framing, cache: true });
    expect(plan[1]).toEqual({ text: settings, cache: true });
    expect(plan.filter(b => b.cache)).toHaveLength(3);
    expect(plan.at(-1)!.cache).toBe(false);
    expect(plan.slice(2, -1).every(b => b.text.length === CACHE_PIECE_CHARS)).toBe(true);
  });
  it("finds this step's pieces again on the next step", () => {
    const a = anthropicCachePlan(framing + settings + convo(20_000)).filter(b => b.cache).map(b => b.text);
    const b = anthropicCachePlan(framing + settings + convo(30_000)).map(b => b.text);
    for (const piece of a) expect(b).toContain(piece);
  });
  it("never splits a two-unit character", () => {
    const p = framing + settings + "\n\nConversation so far:\n" + "😀".repeat(9000);
    expect(anthropicCachePlan(p).every(b => !/[\ud800-\udbff]$/.test(b.text))).toBe(true);
  });
  it("marks nothing in a prompt without the Agent's cuts", () => {
    expect(anthropicCachePlan("one-off question")).toEqual([{ text: "one-off question", cache: false }]);
  });
  it("matches the Agent prompt's own section headings", () => {
    const loop = readFileSync("lib/axiom/agentRuntime/decisionLoop.ts", "utf8");
    for (const marker of CACHE_CUT_MARKERS) expect(loop).toContain(marker.replace(/\n/g, "\\n"));
  });
});

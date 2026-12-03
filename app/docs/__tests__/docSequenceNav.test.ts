import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { DOC_SEQUENCE, docNeighbours } from "@/components/docs/DocSequenceNav";
import { DOC_SECTIONS } from "@/components/docs/DocsSidebar";

describe("docs Previous/Next order", () => {
  it("follows the sidebar order exactly", () => {
    expect(DOC_SEQUENCE.map(item => item.href)).toEqual(DOC_SECTIONS.flatMap(section => section.items.map(item => item.href)));
  });

  it("links each guide to its sidebar neighbours in both directions", () => {
    for (let index = 0; index < DOC_SEQUENCE.length; index += 1) {
      const neighbours = docNeighbours(DOC_SEQUENCE[index].href)!;
      expect(neighbours.prev?.href).toBe(DOC_SEQUENCE[index - 1]?.href);
      expect(neighbours.next?.href).toBe(DOC_SEQUENCE[index + 1]?.href);
    }
  });

  it("only points at guides that exist", () => {
    for (const item of DOC_SEQUENCE) expect(existsSync(`app${item.href}/page.tsx`)).toBe(true);
  });

  it("ignores a trailing slash and shows nothing off the guide list", () => {
    expect(docNeighbours("/docs/faq/")?.next?.href).toBe("/docs/glossary");
    expect(docNeighbours("/pricing")).toBeNull();
  });
});

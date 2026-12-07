import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import WhyPage from "@/app/(marketing)/why/page";
import { whyGaps, whyLadder } from "../whyV19";

describe("/why page", () => {
  it("shows the gaps first and links every step to the next", () => {
    const html = renderToStaticMarkup(createElement(WhyPage));
    expect(html).toContain("Where V19 is thin today");
    const firstGap = html.indexOf(`href="#${whyGaps()[0]!.id}"`);
    const ladderStart = html.indexOf(`id="${whyLadder()[0]!.id}"`);
    expect(firstGap).toBeGreaterThan(-1);
    expect(firstGap).toBeLessThan(ladderStart);
    for (const s of whyLadder()) if (s.next) expect(html).toContain(`href="#${s.next.id}"`);
  });
});

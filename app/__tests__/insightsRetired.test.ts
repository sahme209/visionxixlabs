// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ permanentRedirect: vi.fn() }));
vi.mock("next/navigation", () => nav);

import RetiredInsights from "../insights/page";
import RetiredInsightArticle from "../insights/[...slug]/page";
import sitemap from "../sitemap";

describe("retired consultancy-era insights articles", () => {
  it("sends /insights and every old article URL to /why permanently", () => {
    RetiredInsights();
    RetiredInsightArticle();
    expect(nav.permanentRedirect).toHaveBeenCalledTimes(2);
    expect(nav.permanentRedirect.mock.calls.every(([to]) => to === "/why")).toBe(true);
  });

  it("keeps /insights out of the sitemap", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls.some((url) => /\/insights(\/|$)/.test(url))).toBe(false);
  });
});

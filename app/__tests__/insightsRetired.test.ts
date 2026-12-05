// @vitest-environment node
import { describe, expect, it } from "vitest";
import configuration from "../../next.config";
import sitemap from "../sitemap";

describe("retired consultancy-era insights articles", () => {
  it("sends every old /insights URL to /why permanently", async () => {
    const redirects = await configuration("phase-production-build").redirects!();
    expect(redirects).toEqual(
      expect.arrayContaining([
        { source: "/insights", destination: "/why", permanent: true },
        { source: "/insights/:slug*", destination: "/why", permanent: true },
      ]),
    );
  });

  it("keeps /insights out of the sitemap", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls.some((url) => /\/insights(\/|$)/.test(url))).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import SwitchPage from "../page";

describe("/switch", () => {
  const html = renderToStaticMarkup(createElement(SwitchPage));
  it("states the import offer, the switch credit and no per-user charge from the live constants", () => {
    expect(html).toContain("6 months");
    expect(html).toContain("$2,500");
    expect(html).toContain("$500 of AI credit, up to 5 times");
    expect(html).toContain("up to $25,000 at a time");
    expect(html).toContain("10% of the provider&#x27;s list price");
  });
  it("sends people to sign in and straight to the importer", () => {
    expect(html).toContain('href="/auth/signin?callbackUrl=%2Fcontrol%2Fimport"');
  });
  it("makes no claims about competitors' prices", () => {
    expect(html).not.toMatch(/Harness (charges|costs|price)|Octopus (charges|costs|price)/i);
  });
});

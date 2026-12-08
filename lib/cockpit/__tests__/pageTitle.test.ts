import { describe, expect, it } from "vitest";
import { cockpitPageLabel, cockpitPageTitle } from "../pageTitle";

describe("cockpit page titles", () => {
  it("names the page from the navigation", () => {
    expect(cockpitPageTitle("/control/members")).toBe("Members · V19");
    expect(cockpitPageTitle("/control")).toBe("Overview · V19");
    expect(cockpitPageLabel("/control/usage-billing?tab=invoices")).toBe("Usage & billing");
  });
  it("uses the most specific match for nested pages", () => {
    expect(cockpitPageLabel("/control/usage-billing/automatic-top-up")).toBe("Automatic top-up");
    expect(cockpitPageLabel("/control/code/acme/api/blob")).toBe("Code");
    expect(cockpitPageLabel("/control/code/search")).toBe("Code search");
    expect(cockpitPageLabel("/control/releases/abc")).toBe("Release");
  });
  it("names pages outside the navigation", () => {
    expect(cockpitPageLabel("/control/first-deploy")).toBe("Your first deploy");
    expect(cockpitPageLabel("/control/unknown-page")).toBe("Cockpit");
  });
  it("never returns the site tagline", () => {
    for (const p of [null, "", "/control/", "/control/unknown-page"]) expect(cockpitPageTitle(p)).not.toMatch(/regulated/);
  });
});

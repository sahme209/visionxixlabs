import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { statusTabTitle } from "@/lib/status/publicStatusBuilder";

const c = (id: string, verdict: "operational" | "degraded" | "down" | "unknown", informational = false) => ({ id, label: id, verdict, detail: "", informational });

describe("statusTabTitle", () => {
  it("leads with the same headline the page shows", () => {
    expect(statusTabTitle({ overall: "operational", components: [c("api", "operational")] })).toBe("All systems operational · V19 status");
    expect(statusTabTitle({ overall: "down", components: [c("api", "down")] })).toBe("Major outage · V19 status");
    expect(statusTabTitle({ overall: "degraded", components: [c("api", "degraded")] })).toBe("Partial degradation · V19 status");
    expect(statusTabTitle({ overall: "unknown", components: [c("api", "unknown")] })).toBe("Status unknown · V19 status");
  });
  it("never claims all systems operational when a component has no recent data", () => {
    expect(statusTabTitle({ overall: "operational", components: [c("api", "operational"), c("docs", "unknown", true)] })).toBe("Services operational · V19 status");
  });
  it("is the /status tab title, read once per request with the page", () => {
    const page = readFileSync("app/status/page.tsx", "utf8");
    expect(page).toContain("export async function generateMetadata()");
    expect(page).toContain("title = statusTabTitle(await loadReport());");
    expect(page).toContain("const report = await loadReport();");
    expect(page).toContain("const loadReport = cache(() => buildPublicStatus());");
  });
});

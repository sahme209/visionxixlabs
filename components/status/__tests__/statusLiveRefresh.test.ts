import { describe, expect, it } from "vitest";
import { checkAgeText } from "@/components/status/StatusLiveRefresh";

const at = (iso: string) => new Date(iso);

describe("checkAgeText", () => {
  it("says how old the last check is", () => {
    const checked = at("2026-12-07T23:00:00Z");
    expect(checkAgeText(checked, at("2026-12-07T23:00:40Z"))).toBe("just now");
    expect(checkAgeText(checked, at("2026-12-07T23:01:10Z"))).toBe("1 min ago");
    expect(checkAgeText(checked, at("2026-12-07T23:12:59Z"))).toBe("12 min ago");
    expect(checkAgeText(checked, at("2026-12-08T02:30:00Z"))).toBe("3 h ago");
  });
  it("treats a clock slightly behind the server as just now", () => {
    expect(checkAgeText(at("2026-12-07T23:00:00Z"), at("2026-12-07T22:59:30Z"))).toBe("just now");
  });
});

describe("pages that keep themselves current", () => {
  it("an open incident page and an upcoming or running maintenance page refresh; finished ones stay still", async () => {
    const { readFileSync } = await import("node:fs");
    const incident = readFileSync("app/status/incidents/[id]/page.tsx", "utf8");
    expect(incident).toMatch(/\{!i\.resolvedAt && \([\s\S]*?<StatusLiveRefresh /);
    const maintenance = readFileSync("app/status/maintenance/[id]/page.tsx", "utf8");
    expect(maintenance).toMatch(/\{timing && \([\s\S]*?<StatusLiveRefresh /);
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { latestUpdateText } from "../statusHistory";

const now = new Date("2026-12-07T12:00:00Z");
const at = (iso: string) => ({ createdAt: new Date(iso) });

describe("latestUpdateText", () => {
  it("says how long since the newest update on an open incident", () => {
    expect(latestUpdateText([at("2026-12-07T11:00:00Z"), at("2026-12-07T11:48:00Z")], null, now)).toBe("Latest update 12 min ago");
    expect(latestUpdateText([at("2026-12-07T09:30:00Z")], null, now)).toBe("Latest update 2 h 30 min ago");
    expect(latestUpdateText([at("2026-12-07T11:59:50Z")], null, now)).toBe("Latest update just now");
  });

  it("says plainly when nothing is posted yet, and nothing once resolved", () => {
    expect(latestUpdateText([], null, now)).toBe("No public update posted yet");
    expect(latestUpdateText([at("2026-12-07T11:00:00Z")], new Date("2026-12-07T11:30:00Z"), now)).toBeNull();
  });

  it("puts the email and feed actions on open incident pages, linked to anchors that exist", () => {
    const page = readFileSync("app/status/incidents/[id]/page.tsx", "utf8");
    expect(page).toContain("latestUpdateText(i.updates, i.resolvedAt, now)");
    expect(page).toContain('href="/status#status-subscribe" className="public-feature-action');
    expect(readFileSync("app/status/page.tsx", "utf8")).toContain('id="status-subscribe"');
  });
});

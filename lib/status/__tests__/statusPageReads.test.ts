import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PAST_INCIDENTS_UNREAD, unreadStatusNote, unreadStatusParts } from "../statusPageReads";

describe("unreadStatusParts", () => {
  it("lists only the reads that failed, in page order", () => {
    expect(unreadStatusParts({ incidents: {}, maintenance: [] })).toEqual([]);
    expect(unreadStatusParts({ incidents: null, maintenance: [] })).toEqual(["incidents"]);
    expect(unreadStatusParts({ incidents: {}, maintenance: null })).toEqual(["maintenance"]);
    expect(unreadStatusParts({ incidents: null, maintenance: null })).toEqual(["incidents", "maintenance"]);
  });
  it("treats an empty list as read, not failed", () => {
    expect(unreadStatusParts({ incidents: { incidents: [] }, maintenance: [] })).toEqual([]);
  });
});

describe("unreadStatusNote", () => {
  it("says nothing when everything was read", () => {
    expect(unreadStatusNote([])).toBeNull();
  });
  it("names what couldn't be read and never claims there is nothing", () => {
    const one = unreadStatusNote(["maintenance"])!;
    expect(one).toContain("couldn't read scheduled maintenance right now");
    expect(one).toContain("does not mean there are none");
    expect(one).toContain("every minute");
    const both = unreadStatusNote(["incidents", "maintenance"])!;
    expect(both).toContain("open and past incidents and scheduled maintenance");
    for (const s of [one, both, PAST_INCIDENTS_UNREAD]) expect(s).not.toMatch(/no incidents|all clear|operational/i);
  });
});

describe("/status page wiring", () => {
  const page = readFileSync("app/status/page.tsx", "utf8");
  it("never turns a failed maintenance read into an empty list", () => {
    expect(page).toContain("Promise<MaintenanceView[] | null>");
    expect(page).not.toMatch(/catch \{\s*return \[\];/);
  });
  it("shows the note and keeps 'no incidents' for a real read only", () => {
    expect(page).toContain("unreadStatusParts({ incidents: history, maintenance: maintenanceRead })");
    expect(page).toContain('{history ? "No incidents were published in the last 90 days." : PAST_INCIDENTS_UNREAD}');
    expect(page).toMatch(/role="status"[^>]*border-zinc-500/);
  });
});

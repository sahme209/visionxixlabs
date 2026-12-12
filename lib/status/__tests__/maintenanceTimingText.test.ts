import { describe, expect, it } from "vitest";
import { maintenanceTimingText } from "@/lib/status/statusHistory";

const at = (iso: string) => new Date(iso);
const start = at("2026-12-08T02:00:00Z");
const end = at("2026-12-08T04:00:00Z");

describe("maintenanceTimingText", () => {
  it("counts down to a scheduled window", () => {
    expect(maintenanceTimingText("scheduled", start, end, at("2026-12-07T20:30:00Z"))).toBe("Starts in 5 h 30 min");
    expect(maintenanceTimingText("scheduled", start, end, at("2026-12-08T01:45:00Z"))).toBe("Starts in 15 min");
    expect(maintenanceTimingText("scheduled", start, end, at("2026-12-05T02:00:00Z"))).toBe("Starts in 3 d");
  });
  it("says starting now when the start time has passed but the window has not begun", () => {
    expect(maintenanceTimingText("scheduled", start, end, at("2026-12-08T02:01:00Z"))).toBe("Starting now");
    expect(maintenanceTimingText("scheduled", start, end, at("2026-12-08T01:59:40Z"))).toBe("Starting now");
  });
  it("counts down to the end of a window in progress", () => {
    expect(maintenanceTimingText("in_progress", start, end, at("2026-12-08T03:20:00Z"))).toBe("Ends in 40 min");
  });
  it("never claims a window ended before V19 marks it complete", () => {
    expect(maintenanceTimingText("in_progress", start, end, at("2026-12-08T04:03:00Z"))).toBe("Due to finish now");
  });
  it("says nothing for finished or cancelled windows", () => {
    expect(maintenanceTimingText("completed", start, end, at("2026-12-08T05:00:00Z"))).toBeNull();
    expect(maintenanceTimingText("cancelled", start, end, at("2026-12-07T05:00:00Z"))).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { describeRoutineCadence, nextRoutineRunAt, parseRoutineSpec, routineRunPrompt, watchVerdict } from "../routines";

const base = { kind: "schedule", name: "Morning summary", instruction: "Summarise failed deploys since yesterday", cadence: "daily" };

describe("routine spec", () => {
  it("accepts a valid schedule with defaults", () => {
    expect(parseRoutineSpec(base)).toEqual({ ok: true, spec: { kind: "schedule", name: "Morning summary", instruction: "Summarise failed deploys since yesterday", cadence: "daily", atHour: 9, atMinute: 0, dayOfWeek: 1, timezone: "UTC" } });
  });
  it("refuses bad kinds, cadences, times and time zones", () => {
    expect(parseRoutineSpec({ ...base, kind: "cron" })).toMatchObject({ ok: false, error: "routine_kind_invalid" });
    expect(parseRoutineSpec({ ...base, cadence: "every_15_minutes" })).toMatchObject({ ok: false, error: "routine_cadence_invalid" });
    expect(parseRoutineSpec({ ...base, kind: "watch", cadence: "weekly" })).toMatchObject({ ok: false, error: "routine_cadence_invalid_for_watch" });
    expect(parseRoutineSpec({ ...base, atHour: 24 })).toMatchObject({ ok: false, error: "routine_time_invalid" });
    expect(parseRoutineSpec({ ...base, atMinute: 1.5 })).toMatchObject({ ok: false, error: "routine_time_invalid" });
    expect(parseRoutineSpec({ ...base, timezone: "Mars/Olympus" })).toMatchObject({ ok: false, error: "routine_timezone_invalid" });
    expect(parseRoutineSpec({ ...base, name: "" })).toMatchObject({ ok: false, error: "routine_name_invalid" });
    expect(parseRoutineSpec({ ...base, instruction: "x".repeat(2001) })).toMatchObject({ ok: false, error: "routine_instruction_invalid" });
  });
  it("allows 15-minute watches", () => {
    expect(parseRoutineSpec({ ...base, kind: "watch", cadence: "every_15_minutes" })).toMatchObject({ ok: true });
  });
});

describe("next run", () => {
  const spec = (over: Record<string, unknown>) => ({ cadence: "daily" as const, atHour: 9, atMinute: 0, dayOfWeek: 1, timezone: "UTC", ...over });
  it("runs every 15 minutes on the quarter hour", () => {
    expect(nextRoutineRunAt(spec({ cadence: "every_15_minutes" }), new Date("2026-12-05T10:07:00Z")).toISOString()).toBe("2026-12-05T10:15:00.000Z");
    expect(nextRoutineRunAt(spec({ cadence: "every_15_minutes" }), new Date("2026-12-05T10:15:00Z")).toISOString()).toBe("2026-12-05T10:30:00.000Z");
  });
  it("runs hourly at the chosen minute", () => {
    expect(nextRoutineRunAt(spec({ cadence: "hourly", atMinute: 30 }), new Date("2026-12-05T10:07:00Z")).toISOString()).toBe("2026-12-05T10:30:00.000Z");
    expect(nextRoutineRunAt(spec({ cadence: "hourly", atMinute: 5 }), new Date("2026-12-05T10:07:00Z")).toISOString()).toBe("2026-12-05T11:05:00.000Z");
  });
  it("runs daily at local time in the person's time zone, across daylight saving", () => {
    const ny = spec({ timezone: "America/New_York" });
    expect(nextRoutineRunAt(ny, new Date("2026-12-05T10:00:00Z")).toISOString()).toBe("2026-12-05T14:00:00.000Z");
    expect(nextRoutineRunAt(ny, new Date("2026-12-05T14:00:00Z")).toISOString()).toBe("2026-12-06T14:00:00.000Z");
    // 9:00 EDT in July is 13:00 UTC.
    expect(nextRoutineRunAt(ny, new Date("2026-07-01T00:00:00Z")).toISOString()).toBe("2026-07-01T13:00:00.000Z");
  });
  it("skips weekends for weekdays and picks the day for weekly", () => {
    // 2026-12-05 is a Saturday.
    expect(nextRoutineRunAt(spec({ cadence: "weekdays" }), new Date("2026-12-05T10:00:00Z")).toISOString()).toBe("2026-12-07T09:00:00.000Z");
    expect(nextRoutineRunAt(spec({ cadence: "weekly", dayOfWeek: 3 }), new Date("2026-12-05T10:00:00Z")).toISOString()).toBe("2026-12-09T09:00:00.000Z");
  });
  it("describes cadences in plain words", () => {
    expect(describeRoutineCadence(spec({ cadence: "weekdays", timezone: "America/New_York" }))).toBe("Every weekday at 09:00 (America/New_York)");
    expect(describeRoutineCadence(spec({ cadence: "every_15_minutes" }))).toBe("Every 15 minutes");
    expect(describeRoutineCadence(spec({ cadence: "weekly", dayOfWeek: 5 }))).toBe("Every Friday at 09:00 (UTC)");
  });
});

describe("runs", () => {
  it("asks watches for an ALERT/OK verdict and tasks to propose changes", () => {
    expect(routineRunPrompt({ kind: "watch", name: "Errors", instruction: "Error rate above 2%" })).toContain('"ALERT:"');
    expect(routineRunPrompt({ kind: "schedule", name: "Summary", instruction: "Summarise" })).toContain("propose it for my approval");
  });
  it("only alerts on ALERT", () => {
    expect(watchVerdict("ALERT: error rate is 4%")).toBe("alert");
    expect(watchVerdict("**ALERT:** error rate is 4%")).toBe("alert");
    expect(watchVerdict("OK: error rate is 0.3%")).toBe("ok");
    expect(watchVerdict("No ALERT needed")).toBe("ok");
  });
});

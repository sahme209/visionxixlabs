import { describe, expect, it } from "vitest";
import { checkFreezeEndJustification, FREEZE_END_WHY_MIN_LENGTH } from "../freezeEndJustification";

describe("checkFreezeEndJustification", () => {
  it("needs at least 10 characters after trimming", () => {
    expect(FREEZE_END_WHY_MIN_LENGTH).toBe(10);
    expect(checkFreezeEndJustification("   short   ", "Incident 42")).toMatchObject({ ok: false, error: "freeze_end_reason_too_short" });
    expect(checkFreezeEndJustification("  Fix is verified  ", "Incident 42")).toEqual({ ok: true, why: "Fix is verified" });
  });
  it("refuses a repeat of the freeze's own reason, ignoring case and spacing", () => {
    expect(checkFreezeEndJustification("peak  SEASON 2026", "Peak season 2026")).toMatchObject({ ok: false, error: "freeze_end_reason_repeats_freeze" });
    expect(checkFreezeEndJustification("Peak season ended early", "Peak season 2026").ok).toBe(true);
  });
  it("caps the length", () => {
    expect(checkFreezeEndJustification("x".repeat(501), "Incident 42")).toMatchObject({ ok: false, error: "freeze_end_reason_too_long" });
  });
});

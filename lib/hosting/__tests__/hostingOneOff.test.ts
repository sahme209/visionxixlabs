import { describe, expect, it } from "vitest";
import { ONE_OFF_MAX_COMMAND, oneOffLabel, oneOffName, validateOneOffCommand } from "../hostingOneOff";

describe("one-off commands", () => {
  it("needs a command and trims it", () => {
    expect(validateOneOffCommand("")).toEqual({ ok: false, error: "command_required" });
    expect(validateOneOffCommand(42)).toEqual({ ok: false, error: "command_required" });
    expect(validateOneOffCommand("  npm run seed  ")).toEqual({ ok: true, command: "npm run seed" });
  });
  it("refuses long commands and nulls", () => {
    expect(validateOneOffCommand("x".repeat(ONE_OFF_MAX_COMMAND + 1))).toEqual({ ok: false, error: "command_too_long" });
    expect(validateOneOffCommand("a\u0000b")).toEqual({ ok: false, error: "command_has_null" });
  });
  it("makes a name the agent accepts", () => {
    const n = oneOffName(new Date("2026-12-12T10:00:00Z"), "user_ABC123xyz");
    expect(n).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/);
  });
  it("labels the first line", () => {
    expect(oneOffLabel("a\nb\nc")).toBe("a (+2 more lines)");
    expect(oneOffLabel("y".repeat(200)).length).toBe(120);
  });
});

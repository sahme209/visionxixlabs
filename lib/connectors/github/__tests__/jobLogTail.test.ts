import { describe, expect, it } from "vitest";
import { jobLogTail } from "../jobLogTail";

const stamp = (line: string, i: number) => `2026-12-12T09:00:${String(i % 60).padStart(2, "0")}.1234567Z ${line}`;

describe("jobLogTail", () => {
  it("keeps the lines around the errors and drops timestamps and group markers", () => {
    const lines = [
      ...Array.from({ length: 100 }, (_, i) => `setup step ${i}`),
      "##[group]Run npm test",
      "FAIL src/login.test.ts",
      "##[error]Expected 200, received 500",
      "after 1", "after 2",
      ...Array.from({ length: 50 }, (_, i) => `cleanup ${i}`),
    ].map(stamp);
    const tail = jobLogTail(lines.join("\n"));
    expect(tail.text).toContain("##[error]Expected 200, received 500");
    expect(tail.text).toContain("FAIL src/login.test.ts");
    expect(tail.text).toContain("Run npm test");
    expect(tail.text).not.toContain("##[group]");
    expect(tail.text).not.toMatch(/2026-12-12T/);
    expect(tail.text).not.toContain("setup step 10\n");
    expect(tail.text).not.toContain("cleanup 40");
    expect(tail.cut).toBe(true);
  });

  it("falls back to the end of the log when nothing is marked as an error", () => {
    const log = Array.from({ length: 2000 }, (_, i) => stamp(`line ${i}`, i)).join("\r\n");
    const tail = jobLogTail(log, 500);
    expect(tail.text.startsWith("…")).toBe(true);
    expect(tail.text.length).toBe(501);
    expect(tail.text.endsWith("line 1999")).toBe(true);
    expect(tail.cut).toBe(true);
  });

  it("returns a short log whole and masks anything shaped like a credential", () => {
    const tail = jobLogTail(["echo start", "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789", "##[error]Process completed with exit code 1."].join("\n"));
    expect(tail.cut).toBe(false);
    expect(tail.text).toContain("Process completed with exit code 1.");
    expect(tail.text).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });
});

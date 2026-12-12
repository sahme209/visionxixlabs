import { describe, expect, it } from "vitest";
import { entrySource } from "../lanePresentation";

describe("entrySource", () => {
  it("names where each place in line came from", () => {
    expect(entrySource({ source: "v19_deploy", runId: null, isRollback: false })).toBe("V19 deploy");
    expect(entrySource({ source: "github_run", runId: "77", isRollback: true })).toBe("GitHub run 77 · rollback");
    expect(entrySource({ source: "external_gate", runId: null, isRollback: false, provider: "harness" })).toBe("Harness run");
  });
  it("says when a run is in a booked slot or waiting for one", () => {
    expect(entrySource({ source: "v19_deploy", runId: null, isRollback: false, inSlot: true })).toBe("V19 deploy · in their booked slot");
    expect(entrySource({ source: "github_run", runId: "77", isRollback: false, inSlot: true })).toBe("GitHub run 77 · in a booked slot");
    expect(entrySource({ source: "github_run", runId: "77", isRollback: false, slotHeld: true })).toBe("GitHub run 77 · waiting for a booked slot");
  });
});

import { describe, expect, it } from "vitest";
import { readOutreachLog, recentContact, setContacted } from "../outreachLog";

const now = new Date("2026-12-05T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe("outreach log", () => {
  it("reads a bad or missing document as empty", () => {
    expect(readOutreachLog(null)).toEqual({ contacted: {} });
    expect(readOutreachLog({ contacted: { a: { at: "nope", by: "x", action: "trial" } } })).toEqual({ contacted: {} });
  });
  it("records who contacted an account, for which reason, and can undo it", () => {
    const log = setContacted({ contacted: {} }, "org_a", "quiet-paying", true, "founder@x.test", now);
    expect(log.contacted.org_a).toEqual({ at: now.toISOString(), by: "founder@x.test", action: "quiet-paying" });
    expect(setContacted(log, "org_a", "quiet-paying", false, "founder@x.test", now)).toEqual({ contacted: {} });
  });
  it("keeps only the newest entries", () => {
    let log = { contacted: {} };
    for (let i = 0; i < 5; i++) log = setContacted(log, `org_${i}`, "trial", true, "f", ago(5 - i), 3);
    expect(Object.keys(log.contacted).sort()).toEqual(["org_2", "org_3", "org_4"]);
  });
  it("covers the same reason for seven days, and never a new reason", () => {
    const log = setContacted({ contacted: {} }, "org_a", "trial", true, "f", ago(3));
    expect(recentContact(log, "org_a", "trial", now)).not.toBeNull();
    expect(recentContact(log, "org_a", "payment", now)).toBeNull();
    expect(recentContact(setContacted({ contacted: {} }, "org_a", "trial", true, "f", ago(8)), "org_a", "trial", now)).toBeNull();
  });
});

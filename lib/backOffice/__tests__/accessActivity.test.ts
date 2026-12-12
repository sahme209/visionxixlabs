import { describe, expect, it } from "vitest";
import { classifyRow, summarizeAccessActivity, type ActivityRow } from "../accessActivity";

const NOW = Date.parse("2026-12-07T17:30:00Z");
const row = (action: string, minutesAgo: number, metadata: Record<string, unknown>): ActivityRow => ({ action: `back_office.${action}`, createdAt: new Date(NOW - minutesAgo * 60_000), metadata });

describe("who tried to get in", () => {
  it("is quiet when only the owner opened and unlocked", () => {
    const a = summarizeAccessActivity([
      row("access", 5, { outcome: "granted", email: "owner@example.test", ip: "1.1.1.1" }),
      row("step_up", 6, { outcome: "ok", method: "passkey", passkey: "MacBook", ip: "1.1.1.1" }),
    ], NOW);
    expect(a.tone).toBe("quiet");
    expect(a.headline).toBe("Quiet. No refused attempts in the last 24 hours.");
    expect(a.needsALook).toEqual([]);
    expect(a.lastUnlock).toMatchObject({ method: "passkey", network: "1.1.1.1" });
    expect(a.hours).toHaveLength(24);
    expect(a.hours[23].ok).toBe(2);
  });

  it("puts someone else signed in first and raises the alarm", () => {
    const a = summarizeAccessActivity([
      row("access", 1, { outcome: "granted", email: "owner@example.test", ip: "1.1.1.1" }),
      row("access", 30, { outcome: "refused", reason: "hidden", email: "intruder@example.test", ip: "9.9.9.9" }),
    ], NOW);
    expect(a.tone).toBe("alarm");
    expect(a.needsALook[0].text).toContain("intruder@example.test");
    expect(a.headline).toBe("1 refused attempt from 1 network in the last 24 hours.");
    expect(a.networks[0]).toMatchObject({ network: "9.9.9.9", refused: 1, reasons: ["someone else signed in"] });
  });

  it("explains failed checks in plain words and watches a single one", () => {
    const a = summarizeAccessActivity([row("step_up", 10, { outcome: "refused", method: "passkey", error: "counter_went_back", ip: "2.2.2.2" })], NOW);
    expect(a.tone).toBe("watch");
    expect(a.needsALook[0].text).toBe("An unlock failed: a passkey counter that went backwards (possible copied key).");
  });

  it("flags a recovery code used while a passkey exists, but not a first-time code", () => {
    expect(classifyRow(row("step_up", 1, { outcome: "ok", method: "recovery", hadPasskey: true }))).toMatchObject({ kind: "recovery_used", urgent: true });
    expect(classifyRow(row("step_up", 1, { outcome: "ok", method: "recovery", hadPasskey: false }))).toMatchObject({ kind: "recovery_used", urgent: false });
    const a = summarizeAccessActivity([row("recovery_code", 3, { outcome: "ok", hasPasskey: true, ip: "3.3.3.3" })], NOW);
    expect(a.tone).toBe("alarm");
    expect(a.headline).toBe("1 recovery code used instead of a passkey in the last 24 hours.");
    expect(a.lockChanges).toHaveLength(1);
  });

  it("keeps older refusals listed but out of the 24-hour headline", () => {
    const a = summarizeAccessActivity([row("access", 3 * 1440, { outcome: "refused", reason: "rate_limited", ip: "4.4.4.4" })], NOW);
    expect(a.tone).toBe("quiet");
    expect(a.needsALook).toHaveLength(1);
    expect(a.hours.every((h) => h.refused === 0)).toBe(true);
  });

  it("ignores unrelated rows, malformed metadata and owner unlock prompts as refusals", () => {
    const a = summarizeAccessActivity([
      { action: "billing.charge", createdAt: new Date(NOW), metadata: {} },
      { action: "back_office.access", createdAt: new Date(NOW), metadata: ["x"] },
      row("access", 2, { outcome: "refused", reason: "step_up", email: "owner@example.test", ip: "1.1.1.1" }),
    ], NOW, { truncated: true });
    expect(a.tone).toBe("quiet");
    expect(a.networks).toEqual([{ network: "1.1.1.1", attempts: 1, refused: 0, lastAt: new Date(NOW - 120_000), reasons: [] }]);
    expect(a.truncated).toBe(true);
  });

  it("lists Lock every browser as a change to the lock, and a failed one as needing a look", () => {
    const at = new Date(Date.UTC(2026, 11, 12, 9));
    const a = summarizeAccessActivity(
      [
        { action: "back_office.locked_everywhere", createdAt: at, metadata: { outcome: "ok", email: "owner@example.com", ip: "203.0.113.5" } },
        { action: "back_office.passkey_removed", createdAt: at, metadata: { outcome: "ok", othersLocked: true, ip: "203.0.113.5" } },
        { action: "back_office.locked_everywhere", createdAt: at, metadata: { outcome: "refused", ip: "203.0.113.5" } },
      ],
      at.getTime() + 60_000,
      { visitsTruncated: true },
    );
    expect(a.lockChanges.map((e) => e.text)).toEqual(["Every browser was locked by owner@example.com.", "A passkey was removed and every other browser was locked."]);
    expect(a.needsALook[0].text).toContain("could not be saved");
    expect(a.truncated).toBe(false);
    expect(a.visitsTruncated).toBe(true);
  });
});

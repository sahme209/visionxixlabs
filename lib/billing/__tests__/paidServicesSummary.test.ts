import { describe, expect, it } from "vitest";
import { paidServicesSummary, type ServerFact } from "../paidServicesSummary";

const now = new Date("2026-12-06T12:00:00Z");
const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
const server = (over: Partial<ServerFact>): ServerFact => ({ name: "web", sizeLabel: "Small", priceCents: 2900, phase: "running", paidUntil: inDays(20), stopsAt: inDays(23), deletedAfter: inDays(34), ...over });

describe("paidServicesSummary", () => {
  it("shows nothing for a workspace that never bought a paid add-on", () => {
    expect(paidServicesSummary({ rooms: [], servers: [], archive: { state: "not_started", activeUntil: null, windows: 0 } }, now)).toEqual([]);
    expect(paidServicesSummary({ rooms: [], servers: [], archive: null }, now)).toEqual([]);
  });

  it("lists an active archive with its paid-until date and what happens after", () => {
    const [row] = paidServicesSummary({ rooms: [], servers: [], archive: { state: "active", activeUntil: inDays(200), windows: 3 } }, now);
    expect(row).toMatchObject({ key: "sealed_archive", tone: "active", status: `Paid until ${inDays(200).slice(0, 10)}`, what: "3 audit windows archived", manageLabel: "Open archive", daysLeft: 200, countdownLabel: "days left" });
    expect(row.remaining).toBeCloseTo(200 / 365, 3);
    expect(row.next).toMatch(/stay locked/);
  });

  it("marks things ending within 14 days and puts them first", () => {
    const rows = paidServicesSummary({
      rooms: [{ auditorLabel: "Acme LLP", framework: "soc2", state: "open", expiresAt: inDays(60) }],
      servers: [],
      archive: { state: "active", activeUntil: inDays(5), windows: 1 },
    }, now);
    expect(rows.map((r) => r.tone)).toEqual(["ending", "active"]);
    expect(rows[0].what).toBe("1 audit window archived");
    expect(rows[0]).toMatchObject({ manageLabel: "Renew early, $290", daysLeft: 5 });
  });

  it("keeps a lapsed archive for 30 days with a Renew link, then drops it", () => {
    expect(paidServicesSummary({ rooms: [], servers: [], archive: { state: "lapsed", activeUntil: inDays(-10), windows: 2 } }, now)[0]).toMatchObject({ tone: "ended", manageLabel: "Renew, $290 for 12 months", daysLeft: null, remaining: null });
    expect(paidServicesSummary({ rooms: [], servers: [], archive: { state: "lapsed", activeUntil: inDays(-40), windows: 2 } }, now)).toEqual([]);
  });

  it("explains each server phase and skips unpaid ones", () => {
    const rows = paidServicesSummary({ rooms: [], archive: null, servers: [
      server({ name: "a", phase: "awaiting_payment", paidUntil: null }),
      server({ name: "b" }),
      server({ name: "c", phase: "grace", paidUntil: inDays(-1), stopsAt: inDays(2) }),
      server({ name: "d", phase: "cancelled" }),
      server({ name: "e", phase: "stopped", paidUntil: inDays(-5), deletedAfter: inDays(9) }),
    ] }, now);
    expect(rows.map((r) => r.key)).not.toContain("server:a");
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by["server:b"]).toMatchObject({ tone: "active", what: "Small, $29 per 30 days", manageLabel: "Renew, $29 for 30 days", daysLeft: 20, countdownLabel: "days left" });
    expect(by["server:b"].next).toMatch(/then stops/);
    expect(by["server:c"]).toMatchObject({ tone: "ending", daysLeft: 2, countdownLabel: "days until it stops", remaining: 0 });
    expect(by["server:c"].next).toMatch(/\$29 for 30 days/);
    expect(by["server:d"].next).toMatch(/no further charge/);
    expect(by["server:d"]).toMatchObject({ manageLabel: "Open server", countdownLabel: "days until it stops" });
    expect(by["server:e"]).toMatchObject({ tone: "ending", status: `Ended ${inDays(-5).slice(0, 10)}` });
    expect(by["server:e"].next).toMatch(/deleted/);
    expect(by["server:e"]).toMatchObject({ daysLeft: 9, countdownLabel: "days until its disk is deleted" });
  });

  it("lists open auditor rooms and recently expired ones, not closed or refunded", () => {
    const rows = paidServicesSummary({ servers: [], archive: null, rooms: [
      { auditorLabel: "A", framework: "soc2", state: "open", expiresAt: inDays(80) },
      { auditorLabel: "B", framework: "iso27001", state: "expired", expiresAt: inDays(-3) },
      { auditorLabel: "C", framework: "soc2", state: "closed", expiresAt: inDays(50) },
      { auditorLabel: "D", framework: "soc2", state: "refunded", expiresAt: null },
    ] }, now);
    expect(rows.map((r) => r.name)).toEqual(["Auditor room · A", "Auditor room · B"]);
    expect(rows[0].what).toBe("SOC2 audit period");
    expect(rows[0]).toMatchObject({ manageLabel: "Open room", daysLeft: 80 });
    expect(rows[1]).toMatchObject({ tone: "ended", manageLabel: "Open a new room", daysLeft: null });
  });

  it("puts the nearest date first within a group and says 1 day, not 1 days", () => {
    const rows = paidServicesSummary({ archive: null, rooms: [], servers: [server({ name: "late", paidUntil: inDays(12), stopsAt: inDays(15) }), server({ name: "soon", paidUntil: inDays(1), stopsAt: inDays(4) })] }, now);
    expect(rows.map((r) => r.key)).toEqual(["server:soon", "server:late"]);
    expect(rows[0]).toMatchObject({ daysLeft: 1, countdownLabel: "day left" });
  });
});

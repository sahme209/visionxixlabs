import { describe, expect, it } from "vitest";
import { MAX_RECHECKS_PER_RUN, dueForRecheck, recheckChange, recheckEmail } from "../connectorRecheck";

const now = Date.parse("2026-12-12T12:00:00Z");
const row = (id: string, minsAgo: number | null, outcome: string | null, enabled = outcome === "ok") => ({ id, organizationId: "org_1", enabled, lastCheckOutcome: outcome, lastCheckAt: minsAgo === null ? null : new Date(now - minsAgo * 60_000) });

describe("scheduled connector re-check", () => {
  it("checks working connections after an hour and broken ones after 6 hours, oldest first", () => {
    const due = dueForRecheck([
      row("fresh", 30, "ok"), row("hour", 61, "ok"), row("old", 300, "ok"),
      row("broken-recent", 120, "unreachable"), row("broken-old", 400, "needs_credentials"),
      row("signing-in", 999, "pending_sign_in"), row("never", null, null), row("blocked", 999, "ok"),
    ], now, (r) => r.id === "blocked");
    expect(due.map((r) => r.id)).toEqual(["broken-old", "old", "hour"]);
  });
  it("never checks more than 40 in one run", () => {
    expect(dueForRecheck(Array.from({ length: 60 }, (_, i) => row(`s${i}`, 120 + i, "ok")), now)).toHaveLength(MAX_RECHECKS_PER_RUN);
  });
  it("only a change in what the Agent can do sends an email", () => {
    expect(recheckChange("ok", "needs_credentials")).toBe("broke");
    expect(recheckChange("unreachable", "ok")).toBe("recovered");
    expect(recheckChange("ok", "ok")).toBe("unchanged");
    expect(recheckChange("unreachable", "refused")).toBe("unchanged");
    const broke = recheckEmail("broke", { title: "Linear", outcome: "needs_credentials", link: "https://visionxixlabs.com/control/plugins?tab=connectors" });
    expect(broke.subject).toBe("Linear stopped working");
    expect(broke.text).toContain("Its sign-in expired or the token was revoked.");
    expect(broke.text).toContain("Connect again");
    expect(recheckEmail("recovered", { title: "Linear", outcome: "ok", link: "x" }).subject).toBe("Linear works again");
  });
});

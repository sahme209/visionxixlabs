import { describe, expect, it } from "vitest";
import { buildLocks, type LockFacts } from "../locks";

const closed: LockFacts = {
  sso: "enforced", scim: "ok", requireTwoStep: true, sessionLimit: true, network: "enforce",
  alertEmails: true, emailDomains: true, timeLimitedAccess: true, accessReviews: true, auditCopy: true,
};
const fresh: LockFacts = {
  sso: "none", scim: "none", requireTwoStep: false, sessionLimit: false, network: "off",
  alertEmails: true, emailDomains: false, timeLimitedAccess: false, accessReviews: false, auditCopy: false,
};

describe("buildLocks", () => {
  it("says every lock is closed and asks for nothing when all are on", () => {
    const s = buildLocks(closed);
    expect(s.closed).toBe(s.total);
    expect(s.total).toBe(10);
    expect(s.headline).toBe("Every lock is closed");
    expect(s.next).toEqual([]);
    expect(s.sub).toBe("Nothing needs you here.");
  });

  it("hides directory sync until company sign-in is connected", () => {
    const s = buildLocks(fresh);
    expect(s.locks.map((l) => l.id)).not.toContain("provisioning");
    expect(s.total).toBe(9);
    expect(buildLocks({ ...fresh, sso: "connected" }).locks.map((l) => l.id)).toContain("provisioning");
  });

  it("ranks by how much a lock protects and offers at most three", () => {
    const s = buildLocks(fresh);
    expect(s.closed).toBe(1); // alert emails are on by default
    expect(s.next.map((l) => l.id)).toEqual(["company_sign_in", "two_step", "session_limits"]);
    expect(s.sub).toMatch(/^Close company sign-in next: leavers lose access/);
  });

  it("puts switched-off alert emails first, ahead of heavier locks", () => {
    const s = buildLocks({ ...fresh, alertEmails: false });
    expect(s.next[0].id).toBe("alert_emails");
    expect(s.next[0].next).toBe("Turn alert emails back on");
  });

  it("treats connected-but-optional company sign-in as half closed with the right next step", () => {
    const s = buildLocks({ ...closed, sso: "connected" });
    const lock = s.locks.find((l) => l.id === "company_sign_in")!;
    expect(lock.state).toBe("partial");
    expect(lock.next).toBe("Require company sign-in");
    expect(s.next.map((l) => l.id)).toEqual(["company_sign_in"]);
  });

  it("maps network monitor and directory attention to half closed", () => {
    const s = buildLocks({ ...closed, network: "monitor", scim: "attention" });
    expect(s.locks.find((l) => l.id === "network")!.state).toBe("partial");
    expect(s.locks.find((l) => l.id === "network")!.next).toBe("Start enforcing the allow list");
    expect(s.locks.find((l) => l.id === "provisioning")!.next).toBe("Fix directory sync");
  });

  it("never counts an unread lock as closed", () => {
    const s = buildLocks({ ...closed, requireTwoStep: null, auditCopy: null });
    expect(s.locks.find((l) => l.id === "two_step")!.state).toBe("unknown");
    expect(s.closed).toBe(8);
    expect(s.headline).toBe("8 of 10 locks are closed");
    expect(s.next).toEqual([]);
    expect(s.sub).toBe("2 couldn't be read just now. Refresh to check again.");
  });

  it("links every lock somewhere a person can close it", () => {
    for (const l of buildLocks({ ...fresh, sso: "connected" }).locks) {
      expect(l.href).toMatch(/^\/control\//);
      expect(l.why.length).toBeGreaterThan(10);
    }
  });
});

import { describe, expect, it } from "vitest";
import { desktopSessionHealth, personLabel, type DshSession } from "../desktopSessionHealth";

const now = new Date("2026-12-09T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
const s = (o: Partial<DshSession> = {}): DshSession => ({ id: "d1", userId: "u1", person: "Dana", member: true, deviceLabel: "Dana's MacBook", lastSeenAt: daysAgo(1), ...o });

describe("desktopSessionHealth", () => {
  it("is quiet when every session belongs to an active member", () => {
    expect(desktopSessionHealth([s(), s({ id: "d2", userId: "u2", person: "Lee" })], now)).toMatchObject({ tone: "ok", needs: [] });
  });

  it("names a former member still signed in, red, with every session to sign out", () => {
    const scene = desktopSessionHealth([s({ member: false }), s({ id: "d2", member: false, deviceLabel: "Dana's PC" }), s({ id: "d3", userId: "u2", person: "Lee" })], now);
    expect(scene.tone).toBe("bad");
    expect(scene.needs[0]).toMatchObject({ kind: "left_workspace", tone: "bad", sessionIds: ["d1", "d2"], action: "Sign out all 2" });
    expect(scene.needs[0].title).toBe("Dana isn't a member any more but is still signed in on 2 devices");
  });

  it("never calls someone a former member when membership is unknown", () => {
    expect(desktopSessionHealth([s({ member: null, person: null })], now).tone).toBe("ok");
    expect(personLabel({ person: null, member: null })).toBe("Someone V19 couldn't name");
    expect(personLabel({ person: null, member: false })).toBe("Someone who left");
  });

  it("groups sessions unused for 30 days, and doesn't list a former member's twice", () => {
    const scene = desktopSessionHealth([s({ lastSeenAt: daysAgo(31) }), s({ id: "d2", userId: "u2", person: "Lee", lastSeenAt: daysAgo(29) }), s({ id: "d3", userId: "u3", person: "Ana", member: false, lastSeenAt: daysAgo(90) })], now);
    const idle = scene.needs.find((n) => n.kind === "idle")!;
    expect(idle).toMatchObject({ tone: "wait", sessionIds: ["d1"], action: "Sign it out" });
    expect(idle.title).toBe("1 desktop session unused for 30 days or more");
  });

  it("flags more than 3 devices for one person without offering a bulk sign-out", () => {
    const four = [1, 2, 3, 4].map((n) => s({ id: `d${n}`, deviceLabel: `Mac ${n}` }));
    expect(desktopSessionHealth(four.slice(0, 3), now).tone).toBe("ok");
    const n = desktopSessionHealth(four, now).needs[0];
    expect(n).toMatchObject({ kind: "many_devices", tone: "wait", sessionIds: [] });
    expect(n.detail).toContain("Mac 1, Mac 2, Mac 3 and 1 more");
  });
});

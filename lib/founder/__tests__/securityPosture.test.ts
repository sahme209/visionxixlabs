import { describe, expect, it } from "vitest";
import { securityAttention, securityPosture, type SecurityInput } from "../securityPosture";

const now = new Date("2026-12-01T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const base: SecurityInput = {
  controls: [],
  titles: { "cs.vault.encryption": "Credentials encrypted at rest" },
  seals: { lastSealAt: hoursAgo(1), lastSealSigned: true, seals7: 160, unsigned7: 0, workspacesBehind: 0 },
  keys: { fieldEncryption: true, auditSigning: true },
};

describe("securityPosture", () => {
  it("uses the latest run of each control and calls an old result stale, never passing", () => {
    const p = securityPosture({ ...base, controls: [
      { controlId: "cs.vault.encryption", status: "fail", detail: "old", checkedAt: hoursAgo(30) },
      { controlId: "cs.vault.encryption", status: "pass", detail: "Key set", checkedAt: hoursAgo(7) },
      { controlId: "x.unknown", status: "pass", detail: "ok", checkedAt: hoursAgo(40) },
    ] }, now);
    expect(p.controls.map((c) => [c.title, c.state])).toEqual([["x.unknown", "stale"], ["Credentials encrypted at rest", "pass"]]);
    expect(securityAttention(p).map((a) => a.text)).toEqual(["Security check has not run for over a day: x.unknown."]);
  });

  it("reports nothing when every check passes, sealing is current and keys are set", () => {
    const p = securityPosture({ ...base, controls: [{ controlId: "cs.vault.encryption", status: "pass", detail: "ok", checkedAt: hoursAgo(2) }] }, now);
    expect(p.sealing.state).toBe("ok");
    expect(securityAttention(p)).toEqual([]);
  });

  it("flags failing and unrunnable checks, an unsigned newest seal, sealing behind and a missing key", () => {
    const p = securityPosture({
      ...base,
      controls: [{ controlId: "a", status: "error", detail: "", checkedAt: hoursAgo(1) }, { controlId: "b", status: "fail", detail: "", checkedAt: hoursAgo(1) }],
      seals: { ...base.seals, lastSealSigned: false, unsigned7: 4 },
      keys: { fieldEncryption: false, auditSigning: false },
    }, now);
    expect(p.controls.map((c) => c.state)).toEqual(["fail", "error"]);
    const items = securityAttention(p);
    expect(items.every((i) => i.area === "security" && i.href === "#security-checks")).toBe(true);
    expect(items.map((i) => i.tone)).toEqual(["failure", "attention", "failure", "failure"]);
    const behind = securityPosture({ ...base, seals: { ...base.seals, workspacesBehind: 2 } }, now);
    expect(securityAttention(behind)[0].text).toMatch(/2 workspaces have activity older than 3 hours/);
  });

  it("treats older unsigned seals as history once the newest seal is signed", () => {
    expect(securityPosture({ ...base, seals: { ...base.seals, unsigned7: 12 } }, now).sealing.state).toBe("ok");
    expect(securityPosture({ ...base, seals: { lastSealAt: null, lastSealSigned: null, seals7: 0, unsigned7: 0, workspacesBehind: 0 } }, now).sealing.state).toBe("idle");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { egressDecision, egressReport, EgressBlockedError, installEgressLock, readEgressPolicy, resetEgressLockForTests } from "../egressLock";

afterEach(() => resetEgressLockForTests());

describe("egress policy", () => {
  it("is open unless asked, and an unknown value locks", () => {
    expect(readEgressPolicy({}).mode).toBe("open");
    expect(readEgressPolicy({ V19_EGRESS: "locked" }).mode).toBe("locked");
    expect(readEgressPolicy({ V19_EGRESS: "lockd" })).toMatchObject({ mode: "locked", invalid: "lockd" });
  });
  it("keeps only well-formed allowed hosts", () => {
    expect(readEgressPolicy({ V19_EGRESS: "locked", V19_EGRESS_ALLOW: "code.corp.example, *.corp.example, http://x, , 10.0.0.0/8" }).allow)
      .toEqual(["code.corp.example", "*.corp.example"]);
  });
});

describe("egress decisions when locked", () => {
  const policy = readEgressPolicy({ V19_EGRESS: "locked", V19_EGRESS_ALLOW: "code.corp.example,*.models.corp" });
  it("allows loopback, cluster services and listed hosts", () => {
    for (const url of ["http://127.0.0.1:3000/x", "http://localhost:11434", "http://[::1]/", "http://ollama.ai.svc:11434", "http://v19.ns.svc.cluster.local", "https://code.corp.example/api", "https://gpu1.models.corp/v1"]) {
      expect(egressDecision(url, policy), url).toEqual({ allowed: true });
    }
  });
  it("refuses the internet and look-alikes", () => {
    for (const url of ["https://api.github.com", "https://code.corp.example.evil.com", "https://models.corp", "http://10.1.2.3/", "https://svc.attacker.com"]) {
      expect(egressDecision(url, policy).allowed, url).toBe(false);
    }
    expect(egressDecision("not a url", policy)).toEqual({ allowed: false, host: "", reason: "bad_url" });
  });
  it("open allows everything", () => expect(egressDecision("https://api.github.com", readEgressPolicy({})).allowed).toBe(true));
});

describe("the fetch lock", () => {
  it("refuses before any request leaves, records it, and passes allowed calls through", async () => {
    const inner = vi.fn(async () => new Response("ok"));
    const target = { fetch: inner as unknown as typeof fetch };
    installEgressLock({ V19_EGRESS: "locked" }, target, () => new Date("2026-12-09T10:00:00Z"));
    await expect(target.fetch("https://api.stripe.com/v1/charges")).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(target.fetch(new Request("https://api.stripe.com/v1/x"))).rejects.toThrow(/v19_egress_blocked/);
    expect(inner).not.toHaveBeenCalled();
    await target.fetch("http://127.0.0.1:3000/api/status");
    expect(inner).toHaveBeenCalledTimes(1);
    expect(egressReport().blocked).toEqual([{ host: "api.stripe.com", count: 2, lastAt: "2026-12-09T10:00:00.000Z" }]);
  });
  it("does nothing when open", () => {
    const original = vi.fn() as unknown as typeof fetch;
    const target = { fetch: original };
    installEgressLock({}, target);
    expect(target.fetch).toBe(original);
  });
});

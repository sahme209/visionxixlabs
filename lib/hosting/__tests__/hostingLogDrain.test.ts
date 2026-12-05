import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyDrainInput, drainBody, drainOf, drainSignature, EMPTY_DRAIN } from "../hostingLogDrain";

describe("log drains", () => {
  it("accepts public https endpoints only and keeps at least one stream", () => {
    const set = applyDrainInput(EMPTY_DRAIN, { url: "https://logs.example.com/v1/intake", streams: ["app"] });
    expect(set).toMatchObject({ ok: true, urlChanged: true, drain: { url: "https://logs.example.com/v1/intake", streams: ["app"] } });
    for (const url of ["http://logs.example.com", "https://localhost/x", "https://10.0.0.5/x", "not a url"]) expect(applyDrainInput(EMPTY_DRAIN, { url }), url).toEqual({ ok: false, error: "invalid_drain_url" });
    expect(applyDrainInput(EMPTY_DRAIN, { streams: [] })).toEqual({ ok: false, error: "invalid_drain_streams" });
    expect(applyDrainInput(EMPTY_DRAIN, { streams: ["app", "secrets"] })).toEqual({ ok: false, error: "invalid_drain_streams" });
  });
  it("keeps the URL unless one is given, removes it with null and resets its last outcome when it changes", () => {
    const current = { ...EMPTY_DRAIN, url: "https://a.example.com", secret: "s", lastOk: false, lastError: "x", lastAt: "t" };
    expect(applyDrainInput(current, { streams: ["build"] })).toMatchObject({ ok: true, urlChanged: false, drain: { url: "https://a.example.com", lastOk: false } });
    expect(applyDrainInput(current, { url: null })).toMatchObject({ ok: true, urlChanged: true, drain: { url: null } });
    expect(applyDrainInput(current, { url: "https://b.example.com" })).toMatchObject({ ok: true, drain: { lastOk: null, lastError: null } });
  });
  it("reads tolerant saved settings", () => {
    expect(drainOf(null)).toEqual(EMPTY_DRAIN);
    expect(drainOf({ url: "enc", streams: ["app", "nope"] }).streams).toEqual(["app"]);
  });
  it("sends NDJSON signed with HMAC-SHA256", () => {
    const body = drainBody({ id: "app1", slug: "web" }, [
      { rolloutId: "r1", stream: "build", text: "npm ci", slot: "web-prod", environment: "prod", commitSha: "a".repeat(40), kind: "release" },
      { rolloutId: "r1", stream: "app", text: 'say "hi"', slot: "web-prod", environment: "prod", commitSha: "a".repeat(40), kind: "release" },
    ], new Date("2026-12-05T10:00:00Z"));
    const lines = body.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ app: "web", environment: "prod", deploymentId: "r1", stream: "app", message: 'say "hi"', timestamp: "2026-12-05T10:00:00.000Z" });
    expect(drainSignature(body, "k")).toBe(`sha256=${createHmac("sha256", "k").update(body).digest("hex")}`);
  });
});

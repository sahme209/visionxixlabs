import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Every name resolves to a private address, so the guarded lookup must refuse before any connection is made.
vi.mock("node:dns", async (orig) => {
  const real = await orig<typeof import("node:dns")>();
  return {
    ...real,
    lookup: (_host: string, _opts: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) =>
      cb(null, [{ address: "10.1.2.3", family: 4 }]),
  };
});

import { probe } from "../watchProbe";

describe("watch probe", () => {
  it("refuses a public-looking name that resolves to a private address", async () => {
    const r = await probe({ url: "https://rebind.example.com/health", method: "GET", timeoutMs: 2000, mustContain: null });
    expect(r).toEqual({ kind: "error", failure: "blocked_address", latencyMs: null });
  });

  it("refuses plain http and private literals before resolving", async () => {
    expect((await probe({ url: "http://example.com/", method: "GET", timeoutMs: 2000, mustContain: null })).kind).toBe("error");
    const r = await probe({ url: "https://127.0.0.1/", method: "GET", timeoutMs: 2000, mustContain: null });
    expect(r).toMatchObject({ kind: "error", failure: "invalid_url" });
  });
});

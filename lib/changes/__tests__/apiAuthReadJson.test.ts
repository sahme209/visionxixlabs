import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: vi.fn() }));
import { NextRequest, NextResponse } from "next/server";
import { readJson } from "../apiAuth";

function streamReq(chunks: string[], headers: Record<string, string> = {}) {
  const enc = new TextEncoder();
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) { if (pulled < chunks.length) c.enqueue(enc.encode(chunks[pulled++])); else c.close(); },
  });
  return { req: new NextRequest("https://x.test/api/v1/changes", { method: "POST", body, headers, duplex: "half" } as unknown as ConstructorParameters<typeof NextRequest>[1]), pulled: () => pulled };
}

describe("readJson", () => {
  it("parses a small JSON body", async () => {
    const { req } = streamReq(['{"a":', "1}"]);
    expect(await readJson(req, 100)).toEqual({ ok: true, value: { a: 1 } });
  });

  it("refuses by declared length without reading", async () => {
    const { req, pulled } = streamReq(["{}"], { "content-length": "5000" });
    const res = await readJson(req, 100);
    expect(res).toBeInstanceOf(NextResponse);
    expect((res as NextResponse).status).toBe(413);
    expect(pulled()).toBeLessThanOrEqual(1);
  });

  it("stops reading once the byte limit is passed", async () => {
    const big = "x".repeat(60);
    const { req, pulled } = streamReq([big, big, big, big, big]);
    const res = await readJson(req, 100);
    expect((res as NextResponse).status).toBe(413);
    expect(pulled()).toBeLessThan(5);
  });

  it("counts bytes, not characters", async () => {
    const { req } = streamReq([JSON.stringify("é".repeat(40))]);
    const res = await readJson(req, 60);
    expect((res as NextResponse).status).toBe(413);
  });

  it("returns 400 for invalid JSON", async () => {
    const { req } = streamReq(["{nope"]);
    expect(((await readJson(req, 100)) as NextResponse).status).toBe(400);
  });
});

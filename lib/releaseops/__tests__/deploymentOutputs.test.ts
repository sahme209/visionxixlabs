import { describe, expect, it } from "vitest";
import { acceptsOutputs, mergeOutputs, readOutputs, validateOutputs } from "../deploymentOutputs";

describe("validateOutputs", () => {
  it("accepts names with strings, numbers and booleans", () => {
    expect(validateOutputs({ db_host: "db.acme.com", "tf.vpc-id": "vpc-1", build: 412, canary: true })).toEqual({ ok: true, outputs: { db_host: "db.acme.com", "tf.vpc-id": "vpc-1", build: "412", canary: "true" } });
  });
  it("refuses bad shapes, names, sizes and counts", () => {
    expect(validateOutputs(null).ok).toBe(false);
    expect(validateOutputs([]).ok).toBe(false);
    expect(validateOutputs({}).ok).toBe(false);
    expect(validateOutputs({ "1bad": "x" }).ok).toBe(false);
    expect(validateOutputs({ ok: { nested: 1 } }).ok).toBe(false);
    expect(validateOutputs({ big: "x".repeat(4097) }).ok).toBe(false);
    expect(validateOutputs(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, "v"]))).ok).toBe(false);
  });
  it("refuses values that look like credentials", () => {
    for (const v of ["AKIAABCDEFGHIJKLMNOP", `ghp_${"a".repeat(36)}`, "postgres://app:hunter2@db.acme.com/app", "-----BEGIN RSA PRIVATE KEY-----", `xoxb-${"1".repeat(12)}`]) {
      const r = validateOutputs({ value: v });
      expect(r.ok, v).toBe(false);
      if (!r.ok) expect(r.detail).toContain("not secret storage");
    }
    expect(validateOutputs({ url: "https://db.acme.com:5432/app" }).ok).toBe(true);
  });
});

describe("mergeOutputs, readOutputs and acceptsOutputs", () => {
  it("overwrites by name and caps the total", () => {
    expect(mergeOutputs({ a: "1", b: "2", junk: 3 }, { b: "3" })).toEqual({ ok: true, outputs: { a: "1", b: "3" } });
    expect(mergeOutputs(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, "v"])), { extra: "x" }).ok).toBe(false);
    expect(readOutputs(null)).toEqual({});
    expect(readOutputs([1])).toEqual({});
  });
  it("takes outputs while running and for 15 minutes after completion", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(acceptsOutputs({ status: "in_progress", completedAt: null }, now)).toBe(true);
    expect(acceptsOutputs({ status: "queued", completedAt: null }, now)).toBe(true);
    expect(acceptsOutputs({ status: "reserved", completedAt: null }, now)).toBe(false);
    expect(acceptsOutputs({ status: "completed", completedAt: new Date(now.getTime() - 10 * 60_000) }, now)).toBe(true);
    expect(acceptsOutputs({ status: "completed", completedAt: new Date(now.getTime() - 16 * 60_000) }, now)).toBe(false);
  });
});

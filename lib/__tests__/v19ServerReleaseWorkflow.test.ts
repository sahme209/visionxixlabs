import { it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

it("runs the V19-started server release contracts (inputs, slot mapping, digest and staging-first rules)", () => {
  const result = spawnSync(process.execPath, ["--test", join(process.cwd(), "scripts/__tests__/v19-server-release.test.mjs")], { cwd: process.cwd(), env: { ...process.env }, encoding: "utf8", timeout: 25_000 });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 30_000);

it("reads the website server's settings from V19 (variables and V19 Secrets) and refuses half a configuration", () => {
  const result = spawnSync(process.execPath, ["--test", join(process.cwd(), "scripts/__tests__/v19-server-settings.test.mjs")], { cwd: process.cwd(), env: { ...process.env }, encoding: "utf8", timeout: 25_000 });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 30_000);

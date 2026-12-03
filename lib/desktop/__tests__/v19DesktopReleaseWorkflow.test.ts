import { it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

it("runs the V19-started desktop release contracts (wrapper checks and V19 approval gate, fake API only)", () => {
  const result = spawnSync(process.execPath, ["--test", join(process.cwd(), "scripts/__tests__/v19-desktop-release.test.mjs")], { cwd: process.cwd(), env: { ...process.env }, encoding: "utf8", timeout: 25_000 });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 30_000);

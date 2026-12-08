import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Guard: the AWS SDK's default HTTP handler has no connection or idle-socket limit, so every file that
 * builds an AWS SDK client must give it one, either AWS_REQUEST_TIMEOUTS or its own requestHandler.
 */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("AWS SDK clients have time limits", () => {
  it("every file that constructs an AWS SDK client sets a request handler limit", () => {
    const missing: string[] = [];
    for (const file of [...sources("lib"), ...sources("app")]) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("@aws-sdk/client-")) continue;
      if (!/new\s+(?:\w+\.)?\w+Client\s*\(/.test(text)) continue;
      if (!text.includes("AWS_REQUEST_TIMEOUTS") && !text.includes("requestHandler")) missing.push(file);
    }
    expect(missing).toEqual([]);
  });
});

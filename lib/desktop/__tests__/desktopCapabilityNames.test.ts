import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { DESKTOP_CAPABILITIES } from "@/lib/desktop/desktopAuthorization";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("desktop capability checks", () => {
  // A check for a name the server never grants hides a screen from every customer
  // (the Repositories directory was unreachable this way in 0.1.30).
  it("only gates on capabilities the server can grant", () => {
    const granted = new Set<string>(DESKTOP_CAPABILITIES);
    const unknown: string[] = [];
    for (const file of sources(join(process.cwd(), "desktop/src"))) {
      for (const match of readFileSync(file, "utf8").matchAll(/capabilities\.includes\(\s*["']([^"']+)["']\s*\)/g)) {
        if (!granted.has(match[1])) unknown.push(`${file.split("desktop/src/")[1]}: ${match[1]}`);
      }
    }
    expect(unknown).toEqual([]);
  });
});

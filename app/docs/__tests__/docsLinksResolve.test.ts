import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every link to a docs guide ("/docs/<slug>", optionally with #anchor or ?query) in product
 * source must point at a guide that exists. Pictures under /docs/<folder>/<file>.webp are
 * public assets, not guides: only links that end right after a slug are checked, and a slug
 * that names a picture folder under public/docs (a media base path) is allowed.
 */
const ROOTS = ["app", "components", "lib", "desktop/src"];
const LINK = /["'`]\/docs\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?(?=["'`#?])/g;

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|tsx)$/.test(name)) yield path;
  }
}

describe("docs links", () => {
  it("point at guides that exist", () => {
    const missing: string[] = [];
    for (const root of ROOTS) {
      for (const file of files(root)) {
        for (const match of readFileSync(file, "utf8").matchAll(LINK)) {
          const route = match[2] ? join("app/docs", match[1], match[2]) : join("app/docs", match[1]);
          const assetFolder = join("public", "docs", match[1], match[2] ?? "");
          if (!existsSync(join(route, "page.tsx")) && !existsSync(assetFolder)) missing.push(`${file}: /docs/${match[1]}${match[2] ? `/${match[2]}` : ""}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Next's webpack build worker sends its whole result to the parent as one JSON
// message. Every route's loader request lists every app path, so the saved
// trace spans grow with the square of the route count. On December 8, 2026
// the server compile's message reached V8's 512 MB string limit (PR 1422:
// "RangeError: Invalid string length at stringify", then a hung build).
// Saving only spans longer than 5 s keeps the message about 180 MB smaller;
// it only thins the local .next/trace debug file.
describe("production build script", () => {
  it("keeps the build worker's trace message under the string limit", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    expect(pkg.scripts.build).toMatch(/NEXT_TRACE_SPAN_THRESHOLD_MS=5000 next build --webpack/);
  });
});

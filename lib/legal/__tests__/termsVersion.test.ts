import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TERMS_VERSION } from "../termsVersion";

describe("click-through terms version", () => {
  it("matches the Last Updated date on the published Terms page", () => {
    const page = readFileSync(join(process.cwd(), "app/terms/page.tsx"), "utf8");
    const m = /Last Updated: ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(page);
    expect(m).not.toBeNull();
    expect(new Date(`${m![1]} 00:00:00 UTC`).toISOString().slice(0, 10)).toBe(TERMS_VERSION);
  });
});

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPLACED_TOOLS, REPLACES_HEADING, REPLACES_LEAD, STAYS_YOURS } from "../replaces";

const text = [REPLACES_HEADING, REPLACES_LEAD, ...REPLACED_TOOLS.flatMap((t) => [t.before, t.examples, t.now, t.detail, t.link.label]), ...STAYS_YOURS].join(" ");

describe("what V19 replaces (homepage)", () => {
  it("names four jobs, matching the heading", () => {
    expect(REPLACES_HEADING).toMatch(/four/);
    expect(REPLACED_TOOLS).toHaveLength(4);
    expect(new Set(REPLACED_TOOLS.map((t) => t.id)).size).toBe(4);
  });

  it("makes no price, ranking or compliance claim", () => {
    expect(text).not.toMatch(/(cheaper|faster|better) than|#1|number one|best[- ]in[- ]class|only (tool|product|platform)/i);
    expect(text).not.toMatch(/SOC ?2|certified|compliant|guarantee/i);
    expect(text).not.toMatch(/\$\d/);
  });

  it("says what V19 does not take over", () => {
    const stays = STAYS_YOURS.join(" ");
    expect(stays).toMatch(/code stays on GitHub or GitLab/);
    expect(stays).toMatch(/own CI runners/);
    expect(stays).toMatch(/Jira, ServiceNow/);
  });

  it("links every row to a page that exists", () => {
    const roots: Record<string, string> = { "/switch": "app/(marketing)/switch/page.tsx", "/docs/change-requests": "app/docs/change-requests/page.tsx", "/compare/github-actions": "app/(marketing)/compare/[rival]/page.tsx", "/change-safety": "app/(marketing)/change-safety" };
    for (const tool of REPLACED_TOOLS) {
      const [path, anchor] = tool.link.href.split("#");
      expect(roots[path], tool.link.href).toBeTruthy();
      expect(existsSync(roots[path]), roots[path]).toBe(true);
      if (anchor) expect(readFileSync("lib/marketing/whyV19.ts", "utf8")).toContain(`${path}#${anchor}`);
    }
  });
});

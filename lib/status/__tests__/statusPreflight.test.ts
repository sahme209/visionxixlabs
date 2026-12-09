import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STATUSPAGE_PATHS } from "@/lib/status/statuspageFormat";
import { STATUS_PREFLIGHT_HEADERS, statusPreflight } from "@/lib/status/statusPreflight";

const root = join(__dirname, "..", "..", "..");

/** Every public status route a browser may read from another site with If-None-Match. */
const CROSS_ORIGIN_ROUTES = [
  ...STATUSPAGE_PATHS.map((p) => `app${p}/route.ts`),
  "app/status/api/v2/openapi.json/route.ts",
  "app/status/feed.xml/route.ts",
  "app/status/maintenance.ics/route.ts",
];

describe("status feed CORS preflight", () => {
  it("answers 204 allowing a cross-origin conditional read and nothing more", () => {
    const res = statusPreflight(new Request("https://visionxixlabs.com/status/api/v2/summary.json", {
      method: "OPTIONS",
      headers: { origin: "https://example.com", "access-control-request-method": "GET", "access-control-request-headers": "if-none-match" },
    }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-headers")).toBe("if-none-match, if-modified-since");
    const methods = res.headers.get("access-control-allow-methods")!.split(",").map((m) => m.trim());
    expect(methods).toEqual(["GET", "HEAD", "OPTIONS"]);
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    expect(Number(res.headers.get("access-control-max-age"))).toBeGreaterThan(0);
  });

  it("never widens to writes or other headers, whatever the browser asks for", () => {
    const res = statusPreflight(new Request("https://visionxixlabs.com/status/feed.xml", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "DELETE", "access-control-request-headers": "authorization, x-custom" },
    }));
    expect(res.headers.get("access-control-allow-methods")).not.toMatch(/POST|PUT|PATCH|DELETE/);
    expect(res.headers.get("access-control-allow-headers")).toBe("if-none-match, if-modified-since");
    expect(Object.keys(STATUS_PREFLIGHT_HEADERS)).not.toContain("access-control-allow-credentials");
  });

  it.each(CROSS_ORIGIN_ROUTES)("%s exports the preflight and allows any origin on GET", (file) => {
    const src = readFileSync(join(root, file), "utf8");
    expect(src).toMatch(/export \{ statusPreflight as OPTIONS \} from "@\/lib\/status\/statusPreflight"/);
    expect(src).toMatch(/statuspageRoute\(|"access-control-allow-origin": "\*"/);
  });
});

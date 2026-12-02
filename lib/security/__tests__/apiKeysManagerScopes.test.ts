import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SELF_SERVICE_SCOPES } from "@/lib/security/selfServiceApiKeyPolicy";

describe("API key form", () => {
  // Keys for the certificate gate, SLOs, governed deploys from CI and more were impossible to
  // create because the form listed only half of the self-service permissions.
  it("offers every self-service permission", () => {
    const form = readFileSync(join(process.cwd(), "components/cockpit/ApiKeysManager.tsx"), "utf8");
    const offered = new Set([...form.matchAll(/\{ id: "([a-z_]+:[a-z_]+)"/g)].map(m => m[1]));
    expect(SELF_SERVICE_SCOPES.filter(scope => !offered.has(scope))).toEqual([]);
  });
});

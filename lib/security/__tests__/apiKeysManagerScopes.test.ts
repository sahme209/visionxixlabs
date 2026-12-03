import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SELF_SERVICE_SCOPES } from "@/lib/security/selfServiceApiKeyPolicy";
import { API_KEY_SCOPE_LABELS } from "@/lib/security/apiKeyScopeLabels";

describe("API key form", () => {
  // Keys for the certificate gate, SLOs, governed deploys from CI and more were impossible to
  // create because the form listed only half of the self-service permissions.
  it("offers every self-service permission", () => {
    const offered = new Set(API_KEY_SCOPE_LABELS.map((s) => s.id as string));
    expect(SELF_SERVICE_SCOPES.filter(scope => !offered.has(scope))).toEqual([]);
  });

  it("is the list both the cockpit and the desktop app show", () => {
    for (const file of ["components/cockpit/ApiKeysManager.tsx", "desktop/src/components/WorkspaceAdminSections.tsx"]) {
      expect(readFileSync(join(process.cwd(), file), "utf8")).toContain("API_KEY_SCOPE_LABELS");
    }
  });
});

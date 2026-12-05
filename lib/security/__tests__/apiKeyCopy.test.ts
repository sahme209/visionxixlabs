import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ALLOWED_IPS_LABEL, apiKeyErrorText } from "../apiKeyCopy";
import { MAX_ALLOWED_CIDRS } from "../ipAllowlist";

it("explains a refused IP range with the limit and the entry, and never shows a raw code", () => {
  expect(apiKeyErrorText("allowed_ips_invalid", "10.0.0.0/4")).toBe(`Allowed IP ranges must be addresses or CIDR ranges such as 203.0.113.0/24, at most ${MAX_ALLOWED_CIDRS} (check 10.0.0.0/4).`);
  expect(apiKeyErrorText("governance_enrolled_credential_increase")).toMatch(/until it is unenrolled/);
  expect(apiKeyErrorText("something_new")).not.toMatch(/something_new/);
});

it("desktop and cockpit both create keys with the same IP allow list words", () => {
  for (const file of ["desktop/src/components/WorkspaceAdminSections.tsx", "components/cockpit/ApiKeysManager.tsx"]) {
    const source = readFileSync(file, "utf8");
    expect(source).toContain("ALLOWED_IPS_LABEL");
    expect(source).toContain("apiKeyErrorText(");
    expect(source).not.toContain(ALLOWED_IPS_LABEL);
  }
});

import { describe, expect, it } from "vitest";
import { API_KEY_SCOPE_LABELS } from "@/lib/security/apiKeyScopeLabels";
import { SELF_SERVICE_SCOPES } from "@/lib/security/selfServiceApiKeyPolicy";

describe("API key scope labels", () => {
  it("label every self-service permission exactly once, and nothing else", () => {
    const ids = API_KEY_SCOPE_LABELS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...SELF_SERVICE_SCOPES].sort());
    for (const s of API_KEY_SCOPE_LABELS) expect(s.label.length).toBeGreaterThan(10);
  });
});

import { expect, it } from "vitest";
import { decideSecretScanGate, secretScanGateEnabled } from "../secretScanGate";

it("blocks on open alerts and fails closed when alerts can't be read", () => {
  expect(secretScanGateEnabled(["secret-scan-gate:on"])).toBe(true);
  expect(secretScanGateEnabled(undefined)).toBe(false);
  expect(decideSecretScanGate("acme/api", { ok: true, data: { open: 0, alertNumbers: [] } })).toEqual({ ok: true });
  expect(decideSecretScanGate("acme/api", { ok: true, data: { open: 1, alertNumbers: [4] } })).toMatchObject({ ok: false, error: "open_secret_alerts", open: 1, message: expect.stringContaining("1 open secret-scanning alert.") });
  expect(decideSecretScanGate("acme/api", { ok: false, error: "github_404: Not Found" })).toMatchObject({ error: "secret_scanning_disabled" });
  expect(decideSecretScanGate("acme/api", { ok: false, error: "github_403: forbidden" })).toMatchObject({ error: "secret_scanning_permission_missing" });
  expect(decideSecretScanGate("acme/api", { ok: false, error: "github_unavailable" })).toMatchObject({ error: "secret_scanning_unavailable" });
});

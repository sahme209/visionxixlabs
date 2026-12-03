import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SIGNAL_GROUPS, SIGNAL_PROVIDER_FORMS, signalGroup } from "../../../desktop/src/components/SignalProviderConnections";
import { SIGNAL_DESCRIPTORS, SIGNAL_PROVIDERS } from "@/lib/integrations/signals/signalProviders";

describe("desktop release-signal forms", () => {
  it("has exactly one form, in a shown group, for every server provider", () => {
    expect(SIGNAL_PROVIDER_FORMS.map((f) => f.id).sort()).toEqual([...SIGNAL_PROVIDERS].sort());
    for (const f of SIGNAL_PROVIDER_FORMS) {
      expect(SIGNAL_GROUPS).toContain(signalGroup(f.id));
      expect(f.label).toBe(SIGNAL_DESCRIPTORS[f.id].label.replace(" (Kibana alerting)", "").replace(" alarms", "").replace(" alerts", ""));
    }
  });
  it("never asks for a secret for the keyless cloud providers and explains the trust subject", () => {
    for (const id of ["aws_cloudwatch", "azure_monitor"] as const) {
      const f = SIGNAL_PROVIDER_FORMS.find((x) => x.id === id)!;
      expect(f.fields.some((x) => x.secret)).toBe(false);
      expect(f.note).toContain(`release-signal:${id}`);
    }
  });
});

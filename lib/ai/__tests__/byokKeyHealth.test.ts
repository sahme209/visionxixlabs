import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit/secureAudit", () => ({ record: audit }));
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { byokKeyHealth, type ByokHealthFacts } from "../byokKeyHealthKernel";
import { readAnthropicByokHealthFacts, recordByokKeyRejected } from "../workspaceByokHealth";
import { healthLine, timeAgo } from "@/app/control/ai-agents/ProviderKeysPanel";

const base: ByokHealthFacts = { keyUpdatedAt: "2026-12-07T10:00:00.000Z", lastUsedAt: null, lastRejection: null, steps30d: 0, providerListCents30d: 0, v19FeeCents30d: 0 };

describe("byokKeyHealth", () => {
  it("says not used yet for a fresh key", () => {
    expect(byokKeyHealth(base)).toEqual({ status: "not_used_yet" });
  });
  it("says working after a step on the current key", () => {
    expect(byokKeyHealth({ ...base, lastUsedAt: "2026-12-07T11:00:00.000Z" })).toEqual({ status: "working", lastUsedAt: "2026-12-07T11:00:00.000Z" });
  });
  it("puts a rejection first when it is newer than the last good step", () => {
    expect(byokKeyHealth({ ...base, lastUsedAt: "2026-12-07T11:00:00.000Z", lastRejection: { at: "2026-12-07T12:00:00.000Z", kind: "auth" } }))
      .toEqual({ status: "rejected", kind: "auth", at: "2026-12-07T12:00:00.000Z" });
  });
  it("clears a rejection once a later step works", () => {
    expect(byokKeyHealth({ ...base, lastUsedAt: "2026-12-07T13:00:00.000Z", lastRejection: { at: "2026-12-07T12:00:00.000Z", kind: "rate_limited" } }).status).toBe("working");
  });
  it("clears a rejection of the old key when the key is replaced", () => {
    expect(byokKeyHealth({ ...base, keyUpdatedAt: "2026-12-07T14:00:00.000Z", lastRejection: { at: "2026-12-07T12:00:00.000Z", kind: "auth" } })).toEqual({ status: "not_used_yet" });
  });
  it("does not call a step on the old key 'working' for a new key", () => {
    expect(byokKeyHealth({ ...base, keyUpdatedAt: "2026-12-07T14:00:00.000Z", lastUsedAt: "2026-12-07T11:00:00.000Z" })).toEqual({ status: "not_used_yet" });
  });
});

describe("healthLine", () => {
  const now = Date.parse("2026-12-07T12:03:00.000Z");
  const usage = { steps30d: 42, providerListCents30d: 1234, v19FeeCents30d: 123 };
  it("leads with the rejection and what to do", () => {
    const line = healthLine({ status: "rejected", kind: "auth", at: "2026-12-07T12:00:00.000Z", ...usage }, now);
    expect(line).toMatchObject({ tone: "urgent", text: "Anthropic rejected this key 3 min ago. Agent steps stop until you replace it." });
    expect(line?.usage).toBe("42 Agent steps in 30 days · $12.34 billed by Anthropic · $1.23 V19 fee");
  });
  it("explains a rate limit differently from a bad key", () => {
    expect(healthLine({ status: "rejected", kind: "rate_limited", at: "2026-12-07T12:00:00.000Z", ...usage }, now)?.text).toContain("rate-limited");
  });
  it("shows a working key in plain words, with cents under a dollar", () => {
    const line = healthLine({ status: "working", lastUsedAt: "2026-12-07T12:02:50.000Z", steps30d: 1, providerListCents30d: 4, v19FeeCents30d: 0 }, now);
    expect(line).toEqual({ tone: "ok", text: "Working · last Agent step just now", usage: "1 Agent step in 30 days · 4¢ billed by Anthropic · $0.00 V19 fee" });
  });
  it("has nothing to say without health and is honest when it can't be read", () => {
    expect(healthLine(undefined)).toBeNull();
    expect(healthLine(null)?.tone).toBe("quiet");
    expect(healthLine({ status: "not_used_yet", steps30d: 0, providerListCents30d: 0, v19FeeCents30d: 0 })?.usage).toBeUndefined();
  });
  it("formats time ago", () => {
    expect(timeAgo("2026-12-06T12:00:00.000Z", now)).toBe("yesterday");
    expect(timeAgo("2026-12-07T09:00:00.000Z", now)).toBe("3 h ago");
  });
});

describe("workspaceByokHealth IO", () => {
  it("records a rejection with the reason only and never throws", async () => {
    audit.mockRejectedValueOnce(new Error("store down"));
    await expect(recordByokKeyRejected({ organizationId: "org", userId: "u", correlationId: "c1", kind: "auth" })).resolves.toBeUndefined();
    expect(audit.mock.calls[0][0]).toMatchObject({ action: "ai.provider_key_rejected", outcome: "failure", detail: { provider: "anthropic", kind: "auth" } });
  });
  it("adds up 30 days of direct steps and reads the latest rejection", async () => {
    const repo = {
      usageEvent: {
        findFirst: vi.fn().mockResolvedValue({ createdAt: new Date("2026-12-07T11:00:00.000Z") }),
        findMany: vi.fn().mockResolvedValue([
          { billedCents: 10, metadata: { listCostCents: 100 } },
          { billedCents: 5, metadata: { listCostCents: 50 } },
          { billedCents: 1, metadata: null },
        ]),
      },
      secureAuditRecord: { findFirst: vi.fn().mockResolvedValue({ occurredAt: new Date("2026-12-07T12:00:00.000Z"), detail: { kind: "rate_limited" } }) },
    };
    const facts = await readAnthropicByokHealthFacts("org", base.keyUpdatedAt, new Date("2026-12-07T13:00:00.000Z"), repo as never);
    expect(facts).toEqual({
      keyUpdatedAt: base.keyUpdatedAt, lastUsedAt: "2026-12-07T11:00:00.000Z",
      lastRejection: { at: "2026-12-07T12:00:00.000Z", kind: "rate_limited" },
      steps30d: 3, providerListCents30d: 150, v19FeeCents30d: 16,
    });
    expect(repo.usageEvent.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: "org", provider: "anthropic_byok" });
  });
});

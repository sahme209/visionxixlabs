// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ ctx: vi.fn(), pairs: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/founder/founderAccess", () => ({ founderContext: m.ctx }));
vi.mock("@/lib/founder/founderDraftQuality", () => ({ readTrainingPairs: m.pairs }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: m.audit }));
import { GET } from "../route";

const pair = { draftedAt: "2026-12-07T10:00:00Z", sentAt: "2026-12-07T10:05:00Z", system: "s", user: "write to dana@acme.test", draft: "a b", sent: "a c", editRatio: 0.5 };
beforeEach(() => { vi.clearAllMocks(); m.ctx.mockResolvedValue({ email: "f@x.test" }); m.pairs.mockResolvedValue([pair]); });

describe("GET /api/founder/support-training-pairs", () => {
  it("is a plain 404 for anyone but the founder", async () => {
    m.ctx.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(404);
    expect(m.pairs).not.toHaveBeenCalled();
  });
  it("downloads redacted JSONL, audits the export and never caches", async () => {
    const res = await GET();
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toMatch(/v19-ai-support-pairs-\d{4}-\d{2}-\d{2}\.jsonl/);
    const text = await res.text();
    expect(text).not.toContain("dana@acme.test");
    expect(JSON.parse(text.trim()).messages[2].content).toBe("a c");
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "support_training_pairs_exported", metadata: { by: "f@x.test", pairs: 1 } }));
  });
  it("says so when the records cannot be read", async () => {
    m.pairs.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(503);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const store: { document: unknown; version: number } = { document: null, version: 0 };
vi.mock("@/lib/db", () => ({ prisma: { auditLog: { create: vi.fn(async () => ({})) } } }));
vi.mock("@/lib/founder/founderDocs", () => ({
  readFounderDoc: vi.fn(async () => ({ document: structuredClone(store.document), version: store.version })),
  saveFounderDoc: vi.fn(async (_id: string, version: number, _by: string, _summary: string, next: (c: unknown) => object | null) => {
    if (version !== store.version) return null;
    const doc = next(structuredClone(store.document));
    if (!doc) return null;
    store.document = doc; store.version += 1;
    return { version: store.version, document: doc };
  }),
}));
const keys = { x: { k: 1 }, instagram: { k: 1 }, linkedin: { k: 1 }, devto: { apiKey: "k" } };
vi.mock("../credentials.server", () => ({ readChannelKeys: vi.fn(async () => ({ keys })) }));
const sendPost = vi.fn();
vi.mock("../publishers.server", () => ({ sendPost: (...a: unknown[]) => sendPost(...a) }));

import { CHANNEL_IDS, type ChannelId } from "../channels";
import { featureTopics } from "../topics";
import { planRun, readMarketingState, releaseUnsent } from "../queue";
import { CHANGELOG } from "@/lib/marketing/changelog";
import { runMarketingAutopilot } from "../marketingRun.server";

let n = 0;
function seedDrafts() {
  const p = planRun(readMarketingState(null), { now: new Date("2026-12-07T08:00:00Z"), connected: new Set<ChannelId>(CHANNEL_IDS), features: featureTopics(CHANGELOG), xPostsThisMonth: 0, newId: () => `id${++n}` });
  store.document = p.next; store.version = 1;
  return p.drafted;
}
const statuses = () => readMarketingState(store.document).items.map((i) => i.status);

beforeEach(() => { sendPost.mockReset(); delete process.env.V19_AI_URL; delete process.env.V19_SUPPORT_AI_URL; });

describe("marketing run time budget", () => {
  it("stops starting sends once its time is used and gives the rest back for the next run", async () => {
    const drafted = seedDrafts();
    expect(drafted).toHaveLength(3);
    let t = 0;
    sendPost.mockImplementation(async () => { t += 40_000; return { ok: true, url: "https://example.test/p" }; });
    const report = await runMarketingAutopilot(new Date("2026-12-08T19:00:00Z"), { clock: () => t });
    expect(sendPost).toHaveBeenCalledTimes(2);
    expect(report).toMatchObject({ sent: 2, failed: 0, deferred: 1 });
    expect(statuses().sort()).toEqual(["draft", "published", "published"]);

    // The next run sends the post that was given back.
    sendPost.mockImplementation(async () => ({ ok: true }));
    const again = await runMarketingAutopilot(new Date("2026-12-08T20:00:00Z"));
    expect(again.sent).toBe(1);
    expect(statuses()).toEqual(["published", "published", "published"]);
  });

  it("a send that throws is recorded as unknown and the other posts still go out", async () => {
    seedDrafts();
    sendPost.mockImplementationOnce(async () => { throw new Error("boom"); }).mockImplementation(async () => ({ ok: true }));
    const report = await runMarketingAutopilot(new Date("2026-12-08T19:00:00Z"));
    expect(report).toMatchObject({ sent: 2, failed: 1 });
    expect(statuses().sort()).toEqual(["published", "published", "unknown"]);
  });
});

describe("releaseUnsent", () => {
  it("only returns posts still marked publishing, to their earlier status", () => {
    const drafted = seedDrafts();
    const p = planRun(readMarketingState(store.document), { now: new Date("2026-12-08T19:00:00Z"), connected: new Set<ChannelId>(CHANNEL_IDS), features: featureTopics(CHANGELOG), xPostsThisMonth: 0, newId: () => `id${++n}` });
    const s = structuredClone(p.next);
    s.items[0].status = "published";
    const prior = new Map(drafted.map((d) => [d.id, "draft" as const]));
    const out = releaseUnsent(s, prior, "2026-12-08T19:01:00Z");
    expect(out.items.map((i) => i.status)).toEqual(["published", "draft", "draft"]);
  });
});

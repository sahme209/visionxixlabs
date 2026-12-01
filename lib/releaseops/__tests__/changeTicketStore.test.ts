import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ records: vi.fn(), key: vi.fn(), used: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { changeTicketRecord: { findMany: m.records, create: async () => ({}) }, apiKey: { findFirst: m.key }, user: { findUnique: m.user }, deploymentExecution: { findFirst: m.used } } }));
vi.mock("@/lib/desktop/serviceNowTicketConnection", () => ({ createServiceNowTicketConnectionReader: () => ({}) }));
import { changeTicketGate } from "../changeTicketStore";

const t = (state: string, minutes: number, extra: Record<string, unknown> = {}) => ({ provider: "servicenow", ticketKey: "CHG0010005", state, environmentSlug: null, commitSha: null, windowStart: null, windowEnd: null, createdAt: new Date(1_800_000_000_000 + minutes * 60_000), sourceUpdatedAt: null, recordedByApiKeyId: "k1", ...extra });
const gate = (over: Record<string, unknown> = {}) => changeTicketGate({ organizationId: "o", changeTicketRule: { provider: "servicenow" }, environmentSlug: "prod", ticketKey: "CHG0010005", commitSha: "a".repeat(40), now: new Date(), actorUserId: "deployer", environmentId: "e1", ...over });

beforeEach(() => { vi.clearAllMocks(); m.key.mockResolvedValue({ createdBy: "itsm-admin@bank.test" }); m.user.mockResolvedValue({ email: "Deployer@Bank.test" }); m.used.mockResolvedValue(null); });

describe("customer round 16: change tickets", () => {
  it("a closed ticket stays closed, even if a late 'approved' arrives", async () => {
    m.records.mockResolvedValue([t("approved", 9), t("closed", 5), t("approved", 1)]);
    expect(await gate()).toMatchObject({ ok: false, error: "change_ticket_not_approved", state: "closed" });
  });
  it("orders by when the ticket changed in the source system, not by arrival", async () => {
    m.records.mockResolvedValue([t("approved", 9, { sourceUpdatedAt: new Date(1_800_000_000_000) }), t("rejected", 5, { sourceUpdatedAt: new Date(1_800_000_600_000) })]);
    expect(await gate()).toMatchObject({ ok: false, error: "change_ticket_not_approved", state: "rejected" });
  });
  it("refuses a deployer who made the key that recorded the approval", async () => {
    m.records.mockResolvedValue([t("approved", 1)]);
    m.key.mockResolvedValue({ createdBy: "deployer" });
    expect(await gate()).toMatchObject({ ok: false, error: "change_ticket_recorded_by_deployer" });
  });
  it("round 18: keys store the maker's email, so the deployer is matched by email", async () => {
    m.records.mockResolvedValue([t("approved", 1)]);
    m.key.mockResolvedValue({ createdBy: "deployer@bank.test" });
    expect(await gate()).toMatchObject({ ok: false, error: "change_ticket_recorded_by_deployer" });
  });
  it("covers one deployment per environment unless the rule says reusable", async () => {
    m.records.mockResolvedValue([t("approved", 1)]);
    m.used.mockResolvedValue({ id: "earlier" });
    expect(await gate()).toMatchObject({ ok: false, error: "change_ticket_already_used" });
    expect(await gate({ changeTicketRule: { provider: "servicenow", reusable: true } })).toMatchObject({ ok: true });
  });
  it("Jira project prefixes need the dash: OPS doesn't match OPSEC-1", async () => {
    m.records.mockResolvedValue([{ ...t("approved", 1), provider: "jira", ticketKey: "OPSEC-1" }]);
    expect(await gate({ changeTicketRule: { provider: "jira", keyPattern: "OPS" }, ticketKey: "OPSEC-1" })).toMatchObject({ ok: false, error: "change_ticket_invalid" });
  });
});

describe("verify: servicenow — V19 reads the change from ServiceNow", () => {
  const rule = { provider: "servicenow", verify: "servicenow" };
  const live = (state: string, extra: Record<string, unknown> = {}) => vi.fn(async () => ({ ok: true as const, record: { provider: "servicenow", ticketKey: "CHG0010005", state, environmentSlug: null, commitSha: null, windowStart: null, windowEnd: null, createdAt: new Date(), sourceUpdatedAt: null, approvedBy: null, ...extra } }));
  const run = (readLive: ReturnType<typeof live> | (() => Promise<unknown>)) => changeTicketGate({ organizationId: "o", changeTicketRule: rule, environmentSlug: "prod", ticketKey: "CHG0010005", commitSha: "a".repeat(40), now: new Date(), actorUserId: "deployer", environmentId: "e1" }, { readLive: readLive as never });
  it("approves from ServiceNow alone when nothing was pushed", async () => {
    m.records.mockResolvedValue([]);
    expect(await run(live("approved"))).toMatchObject({ ok: true, ticketKey: "CHG0010005" });
  });
  it("refuses when ServiceNow disagrees with a pushed approval", async () => {
    m.records.mockResolvedValue([t("approved", 1)]);
    expect(await run(live("pending"))).toMatchObject({ ok: false, error: "servicenow_change_not_approved", state: "pending" });
    expect(await run(live("closed"))).toMatchObject({ ok: false, error: "servicenow_change_not_approved" });
  });
  it("checks ServiceNow's implementation window and fails closed when ServiceNow can't be read", async () => {
    m.records.mockResolvedValue([]);
    expect(await run(live("approved", { windowStart: new Date(Date.now() + 3_600_000) }))).toMatchObject({ ok: false, error: "change_ticket_outside_window" });
    expect(await run(async () => ({ ok: false, error: "servicenow_verification_unavailable" }))).toMatchObject({ ok: false, error: "servicenow_verification_unavailable" });
  });
});

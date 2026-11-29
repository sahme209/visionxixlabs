import { beforeEach, describe, expect, it, vi } from "vitest";
import { companyDomain, decideSwitchCredit } from "../switchCredit";

describe("switch credit decision", () => {
  const base = { month: "2027-01", productionServices: 6, domain: "acme.com", grantedMonths: [] as string[], domainGrantedToAnotherWorkspace: false };
  it("grants $500 a month while 5+ production services run, up to 5 grants", () => {
    expect(decideSwitchCredit(base)).toEqual({ grant: true, month: "2027-01", cents: 50_000, grantNumber: 1 });
    expect(decideSwitchCredit({ ...base, grantedMonths: ["2026-12", "2027-02", "2027-03", "2027-04"] })).toMatchObject({ grant: true, grantNumber: 5 });
    expect(decideSwitchCredit({ ...base, grantedMonths: ["2026-12", "2027-02", "2027-03", "2027-04", "2027-05"] })).toEqual({ grant: false, reason: "all_grants_used" });
  });
  it("refuses below 5 services, before the program, twice in a month, or for a domain used elsewhere", () => {
    expect(decideSwitchCredit({ ...base, productionServices: 4 })).toEqual({ grant: false, reason: "too_few_services" });
    expect(decideSwitchCredit({ ...base, month: "2026-11" })).toEqual({ grant: false, reason: "before_program" });
    expect(decideSwitchCredit({ ...base, grantedMonths: ["2027-01"] })).toEqual({ grant: false, reason: "already_granted_for_month" });
    expect(decideSwitchCredit({ ...base, domainGrantedToAnotherWorkspace: true })).toEqual({ grant: false, reason: "domain_used_elsewhere" });
    expect(decideSwitchCredit({ ...base, domain: null })).toEqual({ grant: false, reason: "no_company_domain" });
  });
  it("only counts verified company email domains", () => {
    expect(companyDomain("ann@Acme.com", true)).toBe("acme.com");
    expect(companyDomain("ann@gmail.com", true)).toBeNull();
    expect(companyDomain("ann@acme.com", false)).toBeNull();
    expect(companyDomain("not-an-email", true)).toBeNull();
  });
});

const m = vi.hoisted(() => ({ groupBy: vi.fn(), usage: vi.fn(), owner: vi.fn(), user: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { deploymentExecution: { groupBy: m.groupBy }, orgMembership: { findFirst: m.owner }, user: { findUnique: m.user }, addOnPurchase: { findMany: m.findMany, count: m.count, create: m.create } } }));
vi.mock("../productionServiceUsage", () => ({ readProductionServiceUsage: m.usage }));
import { runSwitchCreditGrants } from "../switchCreditRun";

describe("monthly switch credit run", () => {
  beforeEach(() => {
    vi.clearAllMocks(); vi.unstubAllEnvs();
    m.groupBy.mockResolvedValue([{ organizationId: "ws_a" }, { organizationId: "ws_b" }]);
    m.usage.mockImplementation(async (org: string) => ({ services: org === "ws_a" ? 7 : 2 }));
    m.owner.mockResolvedValue({ userId: "u1" });
    m.user.mockResolvedValue({ email: "owner@acme.com", emailVerifiedAt: new Date() });
    m.findMany.mockResolvedValue([]); m.count.mockResolvedValue(0); m.create.mockResolvedValue({});
  });
  it("grants last month's credit once per eligible workspace, expiring in 12 months", async () => {
    const r = await runSwitchCreditGrants(new Date("2027-02-01T06:20:00Z"));
    expect(r).toMatchObject({ month: "2027-01", considered: 2, granted: 1, skipped: { too_few_services: 1 } });
    const data = m.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ organizationId: "ws_a", sku: "switch_credit", deliveredAICreditsCents: 50_000, pricePaidCents: 0, status: "paid", periodMonth: "2027-01", idempotencyKey: "switch_2027-01", purchasedBy: "system:switch_credit:acme.com" });
    expect(data.expiresAt.getTime() - data.appliedAt.getTime()).toBeGreaterThan(360 * 86_400_000);
  });
  it("can be switched off and treats a duplicate as already granted", async () => {
    vi.stubEnv("AXIOM_SWITCH_CREDIT_DISABLED", "true");
    expect((await runSwitchCreditGrants(new Date("2027-02-01T06:20:00Z"))).considered).toBe(0);
    vi.unstubAllEnvs();
    m.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    expect((await runSwitchCreditGrants(new Date("2027-02-01T06:20:00Z"))).skipped).toMatchObject({ already_granted_for_month: 1 });
  });
});

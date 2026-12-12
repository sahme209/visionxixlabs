// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ founder: vi.fn(), adoption: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/founder/founderAccess", () => ({ founderContext: m.founder }));
vi.mock("@/lib/founder/founderFeatureAdoption", () => ({ readFeatureAdoption: m.adoption }));
import { GET } from "../route";
import { FEATURES, featureAdoption, type FeatureId, type FeatureUse } from "@/lib/founder/featureAdoption";

const now = new Date();
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
function adoption() {
  const u = Object.fromEntries(FEATURES.map((f) => [f.id, []])) as unknown as Record<FeatureId, FeatureUse[] | null>;
  u.secrets = [{ org: "org_a", at: ago(2) }, { org: "org_b", at: ago(40) }];
  u.flags = null;
  return featureAdoption({ uses: u, deployingOrgs: ["org_a", "org_b"], payingOrgs: ["org_a"] }, now);
}
beforeEach(() => { vi.clearAllMocks(); m.founder.mockResolvedValue({ email: "f@x.test" }); m.adoption.mockResolvedValue({ adoption: adoption(), capped: false }); });

describe("/api/founder/features-csv", () => {
  it("is invisible to anyone who is not the founder", async () => {
    m.founder.mockResolvedValue(null);
    expect((await GET()).status).toBe(404);
    expect(m.adoption).not.toHaveBeenCalled();
  });
  it("returns one line per feature, unread features empty rather than zero", async () => {
    const res = await GET();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toMatch(/v19-feature-adoption-\d{4}-\d{2}-\d{2}\.csv/);
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines).toHaveLength(FEATURES.length + 1);
    expect(lines[0]).toBe("Feature,Counted from,Read,Workspaces last 30 days,Paying workspaces last 30 days,Workspaces 30 days before,Active workspaces,Share of active workspaces (%),Started,Stopped,Note");
    expect(lines.find((l) => l.startsWith("V19 Secrets,"))).toBe('V19 Secrets,"a deployment read a secret",yes,1,1,1,2,50,1,1,');
    expect(lines.find((l) => l.startsWith("V19 Flags,"))).toBe('V19 Flags,"a flag was switched",no,,,,2,,,,Could not be read');
  });
  it("notes capped counts and answers 503 when nothing could be read", async () => {
    m.adoption.mockResolvedValue({ adoption: adoption(), capped: true });
    expect(await (await GET()).text()).toContain("Some counts may be low");
    m.adoption.mockResolvedValue(null);
    expect((await GET()).status).toBe(503);
  });
});

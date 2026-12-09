import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicStatusReport } from "@/lib/status/publicStatusBuilder";
import {
  STATUSPAGE_ACTIVE_PATH,
  STATUSPAGE_COMPONENTS_PATH,
  STATUSPAGE_INCIDENTS_PATH,
  STATUSPAGE_MAINTENANCES_PATH,
  STATUSPAGE_PATHS,
  STATUSPAGE_STATUS_PATH,
  STATUSPAGE_SUMMARY_PATH,
  STATUSPAGE_UNRESOLVED_PATH,
  STATUSPAGE_UPCOMING_PATH,
  statuspageSummary,
  statuspageUnavailable,
  type StatuspagePath,
} from "@/lib/status/statuspageFormat";
import { statuspageOpenApi } from "@/lib/status/statuspageOpenApi";

const state = vi.hoisted(() => ({ incidentsFail: false, maintenanceFail: false }));

vi.mock("@/lib/db", () => ({
  prisma: {
    statusIncident: { findMany: vi.fn(async () => { if (state.incidentsFail) throw new Error("db down"); return []; }) },
    statusMaintenance: { findMany: vi.fn(async () => { if (state.maintenanceFail) throw new Error("db down"); return []; }) },
  },
}));
vi.mock("@/lib/status/publicStatusBuilder", () => ({
  buildPublicStatus: vi.fn(async () => ({
    generatedAt: "2026-12-09T06:00:00.000Z",
    overall: "operational",
    components: [{ id: "billing_plane", label: "Billing", detail: "ok", verdict: "operational" }],
  })),
}));

const { statuspageRoute } = await import("@/lib/status/statuspageFeed.server");

const report: PublicStatusReport = {
  generatedAt: "2026-12-09T06:00:00.000Z",
  overall: "operational",
  components: [{ id: "billing_plane", label: "Billing", detail: "ok", verdict: "operational" }],
};
const base = { report, incidents: [], maintenances: [], siteUrl: "https://visionxixlabs.com" };

describe("an unread list is never an empty list", () => {
  it("never reports all operational when incidents could not be read", () => {
    expect(statuspageSummary(base).status.indicator).toBe("none");
    expect(statuspageSummary({ ...base, unread: { incidents: true } }).status).toEqual({
      indicator: "minor",
      description: "Status unknown: incidents could not be read",
    });
  });

  it("never reports all operational when maintenance could not be read", () => {
    expect(statuspageSummary({ ...base, unread: { maintenances: true } }).status).toEqual({
      indicator: "minor",
      description: "Status unknown: maintenance could not be read",
    });
  });

  it("keeps a worse status that was actually measured", () => {
    const down = { ...report, overall: "down" as const, components: [{ ...report.components[0], verdict: "down" as const }] };
    expect(statuspageSummary({ ...base, report: down, unread: { incidents: true } }).status.indicator).toBe("major");
  });

  it("names only the list endpoints built from the unread list", () => {
    const incidentPaths = STATUSPAGE_PATHS.filter((p) => statuspageUnavailable(p, { incidents: true }));
    const maintenancePaths = STATUSPAGE_PATHS.filter((p) => statuspageUnavailable(p, { maintenances: true }));
    expect(incidentPaths.sort()).toEqual([STATUSPAGE_INCIDENTS_PATH, STATUSPAGE_UNRESOLVED_PATH].sort());
    expect(maintenancePaths.sort()).toEqual([STATUSPAGE_ACTIVE_PATH, STATUSPAGE_MAINTENANCES_PATH, STATUSPAGE_UPCOMING_PATH].sort());
    for (const p of [STATUSPAGE_SUMMARY_PATH, STATUSPAGE_STATUS_PATH, STATUSPAGE_COMPONENTS_PATH] as StatuspagePath[]) {
      expect(statuspageUnavailable(p, { incidents: true, maintenances: true })).toBeNull();
    }
  });
});

describe("Statuspage routes when a list can't be read", () => {
  beforeEach(() => {
    state.incidentsFail = false;
    state.maintenanceFail = false;
  });
  const req = (path: string, etag?: string) =>
    new Request(`https://visionxixlabs.com${path}`, etag ? { headers: { "if-none-match": etag } } : {});

  it("answers incidents.json with RFC 9457 problem details, not an empty list", async () => {
    state.incidentsFail = true;
    const res = await statuspageRoute(STATUSPAGE_INCIDENTS_PATH)(req(STATUSPAGE_INCIDENTS_PATH));
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("etag")).toBeNull();
    const body = await res.json();
    expect(body).toMatchObject({ status: 503, title: "Incidents could not be read", instance: STATUSPAGE_INCIDENTS_PATH });
    expect(body.type).toBe("https://visionxixlabs.com/docs/status-notifications#feeds");
  });

  it("never turns the failure into a 304, even for a tag that matched before", async () => {
    const ok = await statuspageRoute(STATUSPAGE_UNRESOLVED_PATH)(req(STATUSPAGE_UNRESOLVED_PATH));
    const etag = ok.headers.get("etag")!;
    expect((await statuspageRoute(STATUSPAGE_UNRESOLVED_PATH)(req(STATUSPAGE_UNRESOLVED_PATH, etag))).status).toBe(304);
    state.incidentsFail = true;
    expect((await statuspageRoute(STATUSPAGE_UNRESOLVED_PATH)(req(STATUSPAGE_UNRESOLVED_PATH, etag))).status).toBe(503);
  });

  it("still answers summary.json with the components, the status lowered and a new tag", async () => {
    const before = await statuspageRoute(STATUSPAGE_SUMMARY_PATH)(req(STATUSPAGE_SUMMARY_PATH));
    state.incidentsFail = true;
    const res = await statuspageRoute(STATUSPAGE_SUMMARY_PATH)(req(STATUSPAGE_SUMMARY_PATH, before.headers.get("etag")!));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status.indicator).toBe("minor");
    expect(body.components).toHaveLength(1);
  });

  it("answers the maintenance lists with 503 when maintenance can't be read", async () => {
    state.maintenanceFail = true;
    for (const p of [STATUSPAGE_UPCOMING_PATH, STATUSPAGE_ACTIVE_PATH, STATUSPAGE_MAINTENANCES_PATH] as StatuspagePath[]) {
      const res = await statuspageRoute(p)(req(p));
      expect(res.status, p).toBe(503);
      expect((await res.json()).title).toBe("Maintenance could not be read");
    }
    expect((await statuspageRoute(STATUSPAGE_INCIDENTS_PATH)(req(STATUSPAGE_INCIDENTS_PATH))).status).toBe(200);
  });

  it("matches the OpenAPI ListUnavailable schema exactly, and only list endpoints document a 503", async () => {
    const doc = statuspageOpenApi("https://visionxixlabs.com") as any;
    const schema = doc.components.responses.ListUnavailable.content["application/problem+json"].schema;
    state.incidentsFail = true;
    const body = await (await statuspageRoute(STATUSPAGE_INCIDENTS_PATH)(req(STATUSPAGE_INCIDENTS_PATH))).json();
    expect(Object.keys(body).sort()).toEqual(Object.keys(schema.properties).sort());
    expect(schema.required.sort()).toEqual(Object.keys(body).sort());
    for (const p of STATUSPAGE_PATHS) {
      const has = "503" in doc.paths[p].get.responses;
      expect(has, p).toBe(statuspageUnavailable(p, { incidents: true, maintenances: true }) !== null);
    }
  });
});

import { describe, expect, it } from "vitest";
import type { PublicStatusReport } from "@/lib/status/publicStatusBuilder";
import { STATUSPAGE_PATHS, statuspageEndpoints } from "@/lib/status/statuspageFormat";
import {
  STATUSPAGE_ENDPOINT_DOCS,
  STATUSPAGE_OPENAPI_PATH,
  STATUSPAGE_SCHEMAS,
  STATUSPAGE_SERVICE_DESC_LINK,
  statuspageOpenApi,
} from "@/lib/status/statuspageOpenApi";

type Schema = Record<string, any>;

/**
 * A small JSON Schema checker for the keywords the document uses (type, enum, properties,
 * required, additionalProperties: false, items, $ref, minimum, format date-time/uri). Returns
 * every problem with its path, so a drift names the exact field.
 */
function check(schema: Schema, value: unknown, path = "$"): string[] {
  if (schema.$ref) {
    const name = String(schema.$ref).replace("#/components/schemas/", "");
    const target = STATUSPAGE_SCHEMAS[name];
    if (!target) return [`${path}: unknown $ref ${schema.$ref}`];
    return check(target, value, path);
  }
  const types: string[] = schema.type ? ([] as string[]).concat(schema.type) : [];
  const actual =
    value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
  if (types.length && !types.includes(actual) && !(actual === "integer" && types.includes("number"))) {
    return [`${path}: expected ${types.join("|")}, got ${actual}`];
  }
  const problems: string[] = [];
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${path}: ${JSON.stringify(value)} not in enum`);
  if (typeof value === "number" && typeof schema.minimum === "number" && value < schema.minimum) problems.push(`${path}: below minimum`);
  if (typeof value === "string" && schema.format === "date-time" && Number.isNaN(Date.parse(value))) problems.push(`${path}: not a date-time`);
  if (typeof value === "string" && schema.format === "uri" && !/^https?:\/\//.test(value)) problems.push(`${path}: not a uri`);
  if (actual === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in obj)) problems.push(`${path}.${key}: missing`);
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties?.[key];
      if (sub) problems.push(...check(sub, v, `${path}.${key}`));
      else if (schema.additionalProperties === false) problems.push(`${path}.${key}: not in schema`);
    }
  }
  if (actual === "array" && schema.items) (value as unknown[]).forEach((v, i) => problems.push(...check(schema.items, v, `${path}[${i}]`)));
  return problems;
}

const t = (s: string) => new Date(`2026-12-0${s}Z`);

function fixture() {
  const report: PublicStatusReport = {
    generatedAt: "2026-12-09T04:00:00.000Z",
    overall: "unknown",
    components: [
      { id: "autonomy_loop", label: "Autonomy", verdict: "operational", detail: "ok" },
      { id: "outbound_channel", label: "Email", verdict: "down", detail: "failing" },
      { id: "billing_plane", label: "Billing", verdict: "unknown", detail: "timed out" },
      { id: "cron_self_heal", label: "Scheduled jobs", verdict: "degraded", detail: "slow" },
      { id: "activity", label: "Activity", verdict: "operational", detail: "12 runs", informational: true },
    ],
  };
  const incidents = [
    {
      id: "inc_open", title: "Email delays", impact: "major", status: "monitoring", components: ["outbound_channel", "nope"],
      startedAt: t("8T10:00:00"), resolvedAt: null,
      updates: [
        { id: "u1", status: "investigating", body: "Looking", createdAt: t("8T10:05:00") },
        { id: "u2", status: "monitoring", body: "Fix out", createdAt: t("8T11:00:00") },
      ],
    },
    {
      id: "inc_done", title: "Billing outage", impact: "weird", status: "resolved", components: ["billing_plane"],
      startedAt: t("7T10:00:00"), resolvedAt: t("7T12:00:00"), updates: [],
    },
  ];
  const maintenances = [
    { id: "m_live", title: "DB upgrade", body: "b", status: "in_progress", components: ["autonomy_loop"], scheduledFor: t("9T03:00:00"), scheduledUntil: t("9T05:00:00"), startedAt: t("9T03:00:00") },
    { id: "m_next", title: "Network", body: "b", status: "scheduled", components: [], scheduledFor: t("9T20:00:00"), scheduledUntil: t("9T21:00:00") },
    { id: "m_old", title: "Old", body: "b", status: "completed", components: "bad", scheduledFor: t("1T03:00:00"), scheduledUntil: t("1T04:00:00"), completedAt: t("1T03:30:00") },
    { id: "m_cancel", title: "Gone", body: "b", status: "cancelled", components: [], scheduledFor: t("2T03:00:00"), scheduledUntil: t("2T04:00:00") },
  ];
  return statuspageEndpoints({ report, incidents, maintenances, siteUrl: "https://visionxixlabs.com" });
}

describe("statuspageOpenApi", () => {
  const doc = statuspageOpenApi("https://visionxixlabs.com");

  it("is OpenAPI 3.1 with one server and every endpoint, and nothing else", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers).toEqual([{ url: "https://visionxixlabs.com" }]);
    expect(Object.keys(doc.paths).sort()).toEqual([...STATUSPAGE_PATHS].sort());
    expect(Object.keys(STATUSPAGE_ENDPOINT_DOCS).sort()).toEqual([...STATUSPAGE_PATHS].sort());
  });

  it("gives every operation a unique id, the If-None-Match parameter and a 304", () => {
    const ops = Object.values(doc.paths).map((p: any) => p.get);
    expect(new Set(ops.map((o) => o.operationId)).size).toBe(ops.length);
    for (const op of ops) {
      expect(op.operationId).toMatch(/^[a-z][A-Za-z]+$/);
      expect(op.parameters).toEqual([{ $ref: "#/components/parameters/IfNoneMatch" }]);
      expect(op.responses["304"]).toEqual({ $ref: "#/components/responses/NotModified" });
      expect(op.responses["200"].headers.ETag).toBeDefined();
    }
  });

  it("resolves every $ref in the document", () => {
    const refs = JSON.stringify(doc).match(/"#\/components\/[^"]+"/g) ?? [];
    expect(refs.length).toBeGreaterThan(10);
    for (const r of refs) {
      const [, section, name] = r.slice(1, -1).replace("#/", "").split("/");
      expect((doc.components as any)[section]?.[name], r).toBeDefined();
    }
  });

  it("matches the real output of every endpoint exactly, with no extra or missing fields", () => {
    const endpoints = fixture();
    for (const path of STATUSPAGE_PATHS) {
      const schema = (doc.paths as any)[path].get.responses["200"].content["application/json"].schema;
      expect(check(schema, JSON.parse(JSON.stringify(endpoints[path]))), path).toEqual([]);
    }
  });

  it("covers the edge cases the fixture produces", () => {
    const e = fixture();
    const summary = e["/status/api/v2/summary.json"];
    expect(summary.components.map((c) => c.status)).toContain("degraded_performance");
    expect(summary.components.some((c) => c.status === "under_maintenance")).toBe(true);
    expect(e["/status/api/v2/incidents.json"].incidents.some((i) => i.impact === "none" && i.resolved_at)).toBe(true);
    expect(e["/status/api/v2/scheduled-maintenances.json"].scheduled_maintenances.map((m) => m.status).sort()).toEqual(["completed", "in_progress", "scheduled"]);
  });

  it("catches drift: an extra field, a missing field or a value outside the enum", () => {
    const status = fixture()["/status/api/v2/status.json"];
    const schema = { $ref: "#/components/schemas/StatusOnly" };
    expect(check(schema, { ...status, extra: 1 })).toEqual(["$.extra: not in schema"]);
    expect(check(schema, { page: status.page })).toEqual(["$.status: missing"]);
    expect(check(schema, { ...status, status: { ...status.status, indicator: "unknown" } })).toEqual(['$.status.indicator: "unknown" not in enum']);
  });

  it("links from each endpoint with rel=service-desc and promises no SLA", () => {
    expect(STATUSPAGE_SERVICE_DESC_LINK).toBe(`<${STATUSPAGE_OPENAPI_PATH}>; rel="service-desc"; type="application/openapi+json"`);
    expect(doc.info.description).toMatch(/no uptime or support SLA/);
    expect(JSON.stringify(doc)).not.toMatch(/SOC ?2|ISO 27001|certified|guarantee/i);
  });
});

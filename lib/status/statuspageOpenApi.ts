/**
 * An OpenAPI 3.1 description of every Statuspage v2 endpoint V19 serves, so an integrator can
 * generate a typed client, validate what they receive, or see the conditional GET rules without
 * reading prose. Pure: it is built from STATUSPAGE_PATHS, and a test checks every schema against
 * the real output of statuspageEndpoints with additional properties refused, so this document
 * cannot quietly drift from what the endpoints send.
 *
 * It describes the shape only. It promises no uptime, response time or support: V19 offers no SLA.
 */
import {
  STATUSPAGE_ACTIVE_PATH,
  STATUSPAGE_COMPONENTS_PATH,
  STATUSPAGE_INCIDENTS_PATH,
  STATUSPAGE_LIST_LIMIT,
  STATUSPAGE_MAINTENANCES_PATH,
  STATUSPAGE_PATHS,
  STATUSPAGE_STATUS_PATH,
  STATUSPAGE_SUMMARY_PATH,
  statuspageUnavailable,
  STATUSPAGE_UNRESOLVED_PATH,
  STATUSPAGE_UPCOMING_PATH,
  type StatuspagePath,
} from "./statuspageFormat";

export const STATUSPAGE_OPENAPI_PATH = "/status/api/v2/openapi.json";

/** RFC 8631 link from each Statuspage endpoint to this description. */
export const STATUSPAGE_SERVICE_DESC_LINK = `<${STATUSPAGE_OPENAPI_PATH}>; rel="service-desc"; type="application/openapi+json"`;

type Schema = Record<string, unknown>;

const str: Schema = { type: "string" };
const time: Schema = { type: "string", format: "date-time" };
const nullableTime: Schema = { type: ["string", "null"], format: "date-time" };
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const obj = (properties: Record<string, Schema>, description?: string): Schema => ({
  type: "object",
  ...(description ? { description } : {}),
  required: Object.keys(properties),
  additionalProperties: false,
  properties,
});
const list = (item: string, description?: string): Schema => ({
  type: "array",
  ...(description ? { description } : {}),
  items: ref(item),
});

export const STATUSPAGE_SCHEMAS: Record<string, Schema> = {
  Page: obj({ id: str, name: str, url: { type: "string", format: "uri" }, time_zone: str, updated_at: time }),
  Status: obj(
    {
      indicator: { type: "string", enum: ["none", "minor", "major", "critical", "maintenance"] },
      description: str,
    },
    "Overall status. A check V19 could not complete makes it minor, never none.",
  ),
  Component: obj(
    {
      id: str,
      name: str,
      status: {
        type: "string",
        enum: ["operational", "degraded_performance", "partial_outage", "major_outage", "under_maintenance"],
        description: "The format has no unknown state: a check that could not run is degraded_performance with a description starting \"Could not be checked\".",
      },
      description: str,
      position: { type: "integer", minimum: 1 },
      created_at: time,
      updated_at: time,
      showcase: { type: "boolean" },
      group: { type: "boolean" },
      group_id: { type: "null" },
      page_id: str,
      only_show_if_degraded: { type: "boolean" },
    },
    "One counted component. Informational components are left out, as they are left out of the overall status.",
  ),
  IncidentUpdate: obj({
    id: str,
    incident_id: str,
    status: str,
    body: str,
    created_at: time,
    updated_at: time,
    display_at: time,
  }),
  Incident: obj({
    id: str,
    name: str,
    status: { type: "string", enum: ["investigating", "identified", "monitoring", "resolved"] },
    impact: { type: "string", enum: ["none", "minor", "major", "critical"] },
    created_at: time,
    started_at: time,
    updated_at: time,
    monitoring_at: nullableTime,
    resolved_at: nullableTime,
    shortlink: { type: "string", format: "uri" },
    page_id: str,
    components: list("Component"),
    incident_updates: list("IncidentUpdate", "Newest first."),
  }),
  ScheduledMaintenance: obj(
    {
      id: str,
      name: str,
      status: { type: "string", enum: ["scheduled", "in_progress", "completed"] },
      impact: { type: "string", enum: ["maintenance"] },
      body: str,
      created_at: time,
      updated_at: time,
      scheduled_for: time,
      scheduled_until: time,
      started_at: nullableTime,
      resolved_at: nullableTime,
      shortlink: { type: "string", format: "uri" },
      page_id: str,
      components: list("Component"),
    },
    "Cancelled maintenance is never listed: the format has no such state.",
  ),
  Summary: obj({
    page: ref("Page"),
    status: ref("Status"),
    components: list("Component"),
    incidents: list("Incident", "Unresolved incidents only."),
    scheduled_maintenances: list("ScheduledMaintenance", "Scheduled and in-progress windows only."),
  }),
  StatusOnly: obj({ page: ref("Page"), status: ref("Status") }),
  ComponentList: obj({ page: ref("Page"), components: list("Component") }),
  IncidentList: obj({ page: ref("Page"), incidents: list("Incident") }),
  MaintenanceList: obj({ page: ref("Page"), scheduled_maintenances: list("ScheduledMaintenance") }),
};

/** Which schema each endpoint answers with, and what it holds. */
export const STATUSPAGE_ENDPOINT_DOCS: Record<StatuspagePath, { schema: string; summary: string }> = {
  [STATUSPAGE_SUMMARY_PATH]: { schema: "Summary", summary: "Page, overall status, components, unresolved incidents and scheduled or in-progress maintenance." },
  [STATUSPAGE_STATUS_PATH]: { schema: "StatusOnly", summary: "Page and overall status only." },
  [STATUSPAGE_COMPONENTS_PATH]: { schema: "ComponentList", summary: "Every counted component." },
  [STATUSPAGE_UNRESOLVED_PATH]: { schema: "IncidentList", summary: "Incidents that are not resolved." },
  [STATUSPAGE_INCIDENTS_PATH]: { schema: "IncidentList", summary: `The ${STATUSPAGE_LIST_LIMIT} most recent incidents, newest first, resolved ones included.` },
  [STATUSPAGE_UPCOMING_PATH]: { schema: "MaintenanceList", summary: "Scheduled maintenance that has not started, soonest first." },
  [STATUSPAGE_ACTIVE_PATH]: { schema: "MaintenanceList", summary: "Maintenance in progress, soonest first." },
  [STATUSPAGE_MAINTENANCES_PATH]: { schema: "MaintenanceList", summary: `The ${STATUSPAGE_LIST_LIMIT} most recent maintenance windows, latest start first, completed ones included.` },
};

const operationId = (path: string) =>
  path
    .replace("/status/api/v2/", "")
    .replace(/\.json$/, "")
    .split(/[/-]/)
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join("");

/** The OpenAPI 3.1 document. siteUrl becomes the only server. */
export function statuspageOpenApi(siteUrl: string) {
  const paths: Record<string, unknown> = {};
  for (const path of STATUSPAGE_PATHS) {
    const doc = STATUSPAGE_ENDPOINT_DOCS[path];
    paths[path] = {
      get: {
        operationId: operationId(path),
        summary: doc.summary,
        tags: ["Statuspage v2"],
        parameters: [{ $ref: "#/components/parameters/IfNoneMatch" }],
        responses: {
          "200": {
            description: "The current feed.",
            headers: {
              ETag: { $ref: "#/components/headers/ETag" },
              "Cache-Control": { $ref: "#/components/headers/CacheControl" },
              Link: { $ref: "#/components/headers/Link" },
            },
            content: { "application/json": { schema: ref(doc.schema) } },
          },
          "304": { $ref: "#/components/responses/NotModified" },
          ...(statuspageUnavailable(path, { incidents: true, maintenances: true })
            ? { "503": { $ref: "#/components/responses/ListUnavailable" } }
            : {}),
        },
      },
    };
  }

  return {
    openapi: "3.1.0",
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    info: {
      title: "V19 status (Statuspage v2 format)",
      version: "1.0.0",
      description:
        "V19's public status in the Statuspage v2 JSON format, built from the same load as /status, so every endpoint agrees with the page and with each other. Any site may fetch it (CORS *), and a browser may send If-None-Match from another site: the OPTIONS preflight allows it for GET and HEAD. It reports what V19 measured and never better health than /status shows. V19 offers no uptime or support SLA.",
    },
    servers: [{ url: siteUrl }],
    externalDocs: { description: "How to follow V19's status", url: `${siteUrl}/docs/status-notifications#feeds` },
    tags: [{ name: "Statuspage v2", description: "Read-only, no authentication." }],
    paths,
    components: {
      schemas: STATUSPAGE_SCHEMAS,
      parameters: {
        IfNoneMatch: {
          name: "If-None-Match",
          in: "header",
          required: false,
          description: "An ETag from an earlier answer (a list, W/ form or * also matches). While nothing but the time of the check changed, the answer is 304 with no body.",
          schema: str,
        },
      },
      headers: {
        ETag: { description: "Strong tag of the body, leaving out only the time of the check. Exposed to browsers.", schema: str },
        CacheControl: { description: "public, max-age=60", schema: str },
        Link: { description: "Points to this description (rel=\"service-desc\").", schema: str },
      },
      responses: {
        NotModified: {
          description: "Nothing but the time of the check changed since the tag sent in If-None-Match. No body. The tag is worked out from the feed built for this request, so a 304 is never an old answer.",
          headers: { ETag: { $ref: "#/components/headers/ETag" } },
        },
        ListUnavailable: {
          description: "The incident or maintenance list behind this endpoint could not be read, so V19 answers with RFC 9457 problem details rather than a list that may be missing an entry. Never cached, never a 304. summary.json still answers, with the overall status lowered to minor (\"Status unknown: … could not be read\").",
          headers: { "Retry-After": { description: "Seconds to wait before trying again (60).", schema: str } },
          content: {
            "application/problem+json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["type", "title", "status", "detail", "instance"],
                properties: {
                  type: { type: "string", format: "uri" },
                  title: str,
                  status: { type: "integer", enum: [503] },
                  detail: str,
                  instance: str,
                },
              },
            },
          },
        },
      },
    },
  };
}

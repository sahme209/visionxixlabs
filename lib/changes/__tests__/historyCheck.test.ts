import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HISTORY_DAYS, SAMPLE_PIPELINE, historyCommands, historyCsv, isPipelineActor, parseAuditExport, pipelineKeyFor,
  sampleHistoryExport, sensitiveKind, summarizeHistory,
} from "../historyCheck";

const now = new Date("2026-12-07T12:00:00Z");
const ct = (id: string, name: string, arn: string, extra: Record<string, unknown> = {}) => ({
  eventID: id, eventTime: "2026-12-01T10:00:00Z", eventSource: "ec2.amazonaws.com", eventName: name, recipientAccountId: "123456789012",
  readOnly: false, userIdentity: { type: "AssumedRole", arn }, ...extra,
});
const deployer = "arn:aws:sts::123456789012:assumed-role/github-deploy/run-1";
const person = "arn:aws:sts::123456789012:assumed-role/Admin/jane@example.com";

describe("parseAuditExport", () => {
  it("reads aws cloudtrail lookup-events output, where each record is a JSON string", () => {
    const text = JSON.stringify({ Events: [{ CloudTrailEvent: JSON.stringify(ct("a", "AuthorizeSecurityGroupIngress", person)) }] });
    const p = parseAuditExport(text);
    expect(p.error).toBeNull();
    expect(p.events).toHaveLength(1);
    expect(p.events[0]).toMatchObject({ source: "aws", actor: person, scope: "aws-123456789012" });
  });

  it("reads a CloudTrail log file, skips reads, failures and AWS service changes, and de-duplicates", () => {
    const text = JSON.stringify({ Records: [
      ct("a", "RunInstances", person), ct("a", "RunInstances", person),
      ct("b", "DescribeInstances", person, { readOnly: true }),
      ct("c", "TerminateInstances", person, { errorCode: "AccessDenied" }),
      { ...ct("d", "CreateServiceLinkedRole", ""), userIdentity: { type: "AWSService", invokedBy: "autoscaling.amazonaws.com" } },
    ] });
    const p = parseAuditExport(text);
    expect(p.events.map((e) => e.eventId)).toEqual(["a"]);
    expect(p.notChanges).toBe(2);
    expect(p.providerService).toBe(1);
  });

  it("reads az monitor activity-log list and gcloud logging read output", () => {
    const azure = [{ eventDataId: "z1", eventTimestamp: "2026-12-02T10:00:00Z", operationName: { value: "Microsoft.Network/networkSecurityGroups/securityRules/write" }, resourceId: "/subscriptions/SUB-1/resourceGroups/rg/providers/x", status: { value: "Succeeded" }, caller: "ops@example.com" }];
    const gcp = [{ insertId: "g1", timestamp: "2026-12-03T10:00:00Z", logName: "projects/p1/logs/cloudaudit.googleapis.com%2Factivity", resource: { labels: { project_id: "p1" } }, protoPayload: { methodName: "SetIamPolicy", authenticationInfo: { principalEmail: "dev@example.com" } } }];
    expect(parseAuditExport(JSON.stringify(azure)).events[0]).toMatchObject({ source: "azure", actor: "ops@example.com", scope: "azure-sub-1" });
    expect(parseAuditExport(JSON.stringify(gcp)).events[0]).toMatchObject({ source: "gcp", actor: "dev@example.com", scope: "gcp-p1" });
  });

  it("reads one record per line, and explains files it can't read", () => {
    const lines = [ct("a", "RunInstances", person), ct("b", "RunInstances", deployer)].map((r) => JSON.stringify(r)).join("\n");
    expect(parseAuditExport(lines).events).toHaveLength(2);
    expect(parseAuditExport("  ").error).toBe("empty");
    expect(parseAuditExport("not json at all").error).toBe("not_json");
    expect(parseAuditExport(JSON.stringify({ hello: "world" })).error).toBe("no_records");
  });
});

describe("summarizeHistory", () => {
  it("separates the pipeline from everyone else, by role so every run of the pipeline role counts", () => {
    const p = parseAuditExport(JSON.stringify({ Records: [
      ct("1", "UpdateService", deployer), ct("2", "UpdateService", "arn:aws:sts::123456789012:assumed-role/github-deploy/run-2"),
      ct("3", "AuthorizeSecurityGroupIngress", person), ct("4", "StopLogging", person, { eventSource: "cloudtrail.amazonaws.com" }),
    ] }));
    const s = summarizeHistory(p.events, ["github-deploy"]);
    expect(s).toMatchObject({ total: 4, outside: 2, byPipeline: 2, outsideIdentities: 1, sensitiveOutside: 2 });
    expect(s.findings[0].kind).toBe("audit_trail");
    expect(s.actors[0].actor).toBe(person);
    expect(s.actors.filter((a) => a.isPipeline)).toEqual([expect.objectContaining({ actor: "github-deploy", count: 2 })]);
    expect(s.headline).toMatch(/^2 changes of 4 in one day were made outside your pipeline, by 1 identity\.$/);
    expect(summarizeHistory(p.events, ["github-deploy", "Admin"]).headline).toMatch(/^All 4 changes/);
  });

  it("never treats a bare word inside a name as the pipeline", () => {
    expect(isPipelineActor(person, ["Admin"])).toBe(true);
    expect(isPipelineActor(person, ["Adm"])).toBe(false);
    expect(isPipelineActor(person, [" "])).toBe(false);
    expect(pipelineKeyFor(deployer)).toBe("github-deploy");
    expect(pipelineKeyFor("dev@example.com")).toBe("dev@example.com");
  });

  it("ranks what an auditor asks about first", () => {
    expect(sensitiveKind("cloudtrail.amazonaws.com:StopLogging")).toBe("audit_trail");
    expect(sensitiveKind("iam.amazonaws.com:AttachRolePolicy")).toBe("access");
    expect(sensitiveKind("ec2.amazonaws.com:AuthorizeSecurityGroupIngress")).toBe("network");
    expect(sensitiveKind("rds.amazonaws.com:DeleteDBInstance")).toBe("deletion");
    expect(sensitiveKind("ec2.amazonaws.com:DeleteTags")).toBeNull();
    expect(sensitiveKind("ecs.amazonaws.com:UpdateService")).toBeNull();
  });
});

describe("historyCsv and commands", () => {
  it("lists every change with who made it, and neutralizes spreadsheet formulas", () => {
    const p = parseAuditExport(JSON.stringify({ Records: [ct("1", "RunInstances", "=HYPERLINK(1)")] }));
    const csv = historyCsv(p.events, []);
    expect(csv.split("\n")[0]).toBe("occurred_at_utc,source,account,made_by,identity,action,resource,risk");
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
    expect(csv).toContain("outside pipeline");
  });

  it("fills the start date in and only uses read commands", () => {
    const c = historyCommands(now);
    expect(c.aws.command).toContain("--start-time 2026-09-08");
    expect(c.aws.command).toContain("AttributeKey=ReadOnly,AttributeValue=false");
    expect(c.azure.command).toContain("--offset 90d");
    expect(c.gcp.command).toContain(`--freshness=${HISTORY_DAYS}d`);
    for (const { command } of Object.values(c)) expect(command).toMatch(/^(aws cloudtrail lookup-events|az monitor activity-log list|gcloud logging read) /);
  });

  it("sample data is plainly fake and gives a non-empty result", () => {
    const text = sampleHistoryExport(now);
    expect(text).toContain("111122223333");
    const s = summarizeHistory(parseAuditExport(text).events, [SAMPLE_PIPELINE]);
    expect(s.byPipeline).toBeGreaterThan(50);
    expect(s.outside).toBeGreaterThan(5);
    expect(s.findings.some((f) => f.kind === "audit_trail")).toBe(true);
  });
});

describe("/check page stays private and honest", () => {
  const root = join(__dirname, "../../..");
  const component = readFileSync(join(root, "components/marketing/HistoryCheck.tsx"), "utf8");
  const page = readFileSync(join(root, "app/(marketing)/check/page.tsx"), "utf8");
  it("never sends the file anywhere", () => {
    expect(component).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|navigator\.sendBeacon|WebSocket|EventSource/);
    expect(page).not.toMatch(/\bfetch\(/);
    expect(component).toContain("never uploaded");
  });
  it("doesn't claim a change was wrong or invent urgency", () => {
    expect(page).toContain("never says a change was wrong");
    expect(`${page}\n${component}`).not.toMatch(/only today|limited time|hurry|act now|violation/i);
  });
});

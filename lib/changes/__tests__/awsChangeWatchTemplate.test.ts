import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parse, type Tags } from "yaml";
import { normalizeEvent } from "../observedChange";

// CloudFormation short-form tags, kept as { tag: value } so the structure can be checked.
const cfnTags: Tags = [
  ...["Ref", "Sub", "GetAtt"].map((name) => ({ tag: `!${name}`, resolve: (value: unknown) => ({ [name]: value }) })),
  { tag: "!Equals", collection: "seq" as const, resolve: (value: unknown) => ({ Equals: (value as { toJSON(): unknown }).toJSON() }) },
];
const template = parse(readFileSync("public/aws/v19-change-watch.yaml", "utf8"), { customTags: cfnTags }) as {
  Description: string;
  Parameters: Record<string, { NoEcho?: boolean; Default?: string; AllowedValues?: string[] }>;
  Conditions: Record<string, unknown>;
  Resources: Record<string, { Type: string; Condition?: string; DependsOn?: string; Properties: Record<string, any> }>;
  Outputs: Record<string, { Condition?: string }>;
};
const r = template.Resources;

describe("AWS change watch CloudFormation template", () => {
  it("hides the API key and sends it as a bearer token", () => {
    expect(template.Parameters.V19ApiKey.NoEcho).toBe(true);
    expect(r.V19Connection.Properties.AuthParameters.ApiKeyAuthParameters).toEqual({ ApiKeyName: "Authorization", ApiKeyValue: { Sub: "Bearer ${V19ApiKey}" } });
  });

  it("only lets EventBridge invoke the one destination", () => {
    const statements = r.V19InvokeRole.Properties.Policies[0].PolicyDocument.Statement;
    expect(statements).toEqual([{ Effect: "Allow", Action: "events:InvokeApiDestination", Resource: { GetAtt: "V19Destination.Arn" } }]);
  });

  it("sends successful write calls, shaped as the observed-changes body", () => {
    const rule = r.V19ChangeRule.Properties;
    expect(rule.EventPattern["detail-type"]).toEqual(["AWS API Call via CloudTrail"]);
    expect(rule.EventPattern.detail.errorCode).toEqual([{ exists: false }]);
    const target = rule.Targets[0];
    expect(target.InputTransformer.InputPathsMap).toEqual({ detail: "$.detail" });
    const detail = { eventID: "e1", eventTime: "2026-12-01T10:00:00Z", eventName: "AuthorizeSecurityGroupIngress", eventSource: "ec2.amazonaws.com", recipientAccountId: "123456789012", readOnly: false, userIdentity: { arn: "arn:aws:iam::123456789012:user/alex" } };
    const body = JSON.parse(target.InputTransformer.InputTemplate.replace("<detail>", JSON.stringify(detail)));
    expect(body.provider).toBe("aws_cloudtrail");
    expect(normalizeEvent(body.provider, body.records[0])).toMatchObject({ eventId: "e1", scope: "aws-123456789012", actor: "arn:aws:iam::123456789012:user/alex" });
  });

  it("keeps the description within CloudFormation's limit and says a trail is needed", () => {
    expect(template.Description.length).toBeLessThanOrEqual(1024);
    expect(template.Description).toMatch(/CloudTrail trail/);
  });

  it("only creates a trail when asked, and makes it private, encrypted, multi-Region and validated", () => {
    expect(template.Parameters.CreateTrail).toMatchObject({ Default: "No", AllowedValues: ["Yes", "No"] });
    expect(template.Conditions.MakeTrail).toEqual({ Equals: [{ Ref: "CreateTrail" }, "Yes"] });
    for (const name of ["V19TrailBucket", "V19TrailBucketPolicy", "V19Trail"]) expect(r[name].Condition).toBe("MakeTrail");
    expect(template.Outputs.TrailBucket.Condition).toBe("MakeTrail");
    const bucket = r.V19TrailBucket.Properties;
    expect(bucket.PublicAccessBlockConfiguration).toEqual({ BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
    expect(bucket.LifecycleConfiguration.Rules[0].ExpirationInDays).toBe(90);
    const trail = r.V19Trail.Properties;
    expect(r.V19Trail.DependsOn).toBe("V19TrailBucketPolicy");
    expect(trail).toMatchObject({ IsLogging: true, IsMultiRegionTrail: true, IncludeGlobalServiceEvents: true, EnableLogFileValidation: true, S3BucketName: { Ref: "V19TrailBucket" } });
    const statements = r.V19TrailBucketPolicy.Properties.PolicyDocument.Statement as Array<{ Sid: string; Effect: string; Condition: Record<string, Record<string, unknown>> }>;
    for (const sid of ["CloudTrailAclCheck", "CloudTrailWrite"]) expect(statements.find((x) => x.Sid === sid)?.Condition.StringEquals["aws:SourceArn"]).toBeTruthy();
    expect(statements.find((x) => x.Sid === "DenyInsecureTransport")?.Effect).toBe("Deny");
  });
});

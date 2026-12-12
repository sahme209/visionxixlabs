import { describe, expect, it } from "vitest";
import { judgeTfPlans, parseTfPlanUpload, holdsData, normaliseRoot } from "../tfPlanKernel";
import type { TfPlanFacts, TfPlanRecord } from "../tfPlanRules";

const commit = "a".repeat(40);
const rc = (address: string, type: string, actions: string[], change: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  ({ address, mode: "managed", type, name: address.split(".").pop(), provider_name: "registry.terraform.io/hashicorp/aws", change: { actions, before: null, after: null, after_unknown: {}, ...change }, ...extra });
const upload = (resource_changes: unknown[], plan: Record<string, unknown> = {}, body: Record<string, unknown> = {}) =>
  ({ repository: "acme/infra", commit, root: "./envs/prod/", plan: { format_version: "1.2", terraform_version: "1.9.5", resource_changes, ...plan }, ...body });
const parse = (...a: Parameters<typeof upload>): TfPlanFacts => {
  const r = parseTfPlanUpload(upload(...a));
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const record = (facts: TfPlanFacts, receivedAt = "2026-12-12T10:00:00.000Z"): TfPlanRecord => ({ facts, receivedAt, digest: "d".repeat(64) });
const now = new Date("2026-12-12T12:00:00Z");

describe("parseTfPlanUpload", () => {
  it("counts actions, normalises the root and keeps no attribute value", () => {
    const f = parse([
      rc("aws_instance.web", "aws_instance", ["create"], { after: { ami: "ami-123", user_data: "secret-ish" } }),
      rc("aws_instance.api", "aws_instance", ["update"], { before: { instance_type: "t3.small", tags: { a: "1" } }, after: { instance_type: "t3.large", tags: { a: "1" } } }),
      rc("aws_db_instance.main", "aws_db_instance", ["delete", "create"], { before: { engine_version: "14" }, after: { engine_version: "16" }, replace_paths: [["engine_version"]] }, { action_reason: "replace_because_cannot_update" }),
      rc("aws_iam_role.old", "aws_iam_role", ["delete"]),
      { address: "data.aws_ami.x", mode: "data", type: "aws_ami", change: { actions: ["read"] } },
      rc("aws_s3_bucket.logs", "aws_s3_bucket", ["no-op"], {}, { previous_address: "aws_s3_bucket.log" }),
      rc("aws_vpc.main", "aws_vpc", ["no-op"]),
    ]);
    expect(f.root).toBe("envs/prod");
    expect(f.counts).toEqual({ create: 1, update: 1, replace: 1, delete: 1, read: 1, move: 1, import: 0, forget: 0 });
    expect(f.resources.map((r) => r.action)).toEqual(["delete", "replace", "create", "update", "move"]);
    expect(f.resources.find((r) => r.address === "aws_instance.api")?.changed).toEqual(["instance_type"]);
    expect(f.resources.find((r) => r.address === "aws_db_instance.main")?.replaceBecause).toEqual(["engine_version"]);
    expect(JSON.stringify(f)).not.toContain("t3.large");
    expect(JSON.stringify(f)).not.toContain("secret-ish");
    expect(f.signals.map((s) => s.rule)).toEqual(["data-replaced"]);
    expect(f.signals[0].why).toContain("engine_version cannot change in place");
  });

  it("finds a database destroyed because it left the files", () => {
    const f = parse([rc("aws_rds_cluster.main", "aws_rds_cluster", ["delete"], {}, { action_reason: "delete_because_no_resource_config" })]);
    expect(f.signals).toEqual([{ rule: "data-destroyed", address: "aws_rds_cluster.main", why: "aws_rds_cluster.main will be destroyed because it is no longer in the files." }]);
  });

  it("reads what the change opens, makes public, widens and unguards, and only what is new", () => {
    const f = parse([
      rc("aws_security_group.web", "aws_security_group", ["update"], {
        before: { ingress: [{ cidr_blocks: ["10.0.0.0/8"] }], egress: [{ cidr_blocks: ["0.0.0.0/0"] }] },
        after: { ingress: [{ cidr_blocks: ["0.0.0.0/0"] }], egress: [{ cidr_blocks: ["0.0.0.0/0"] }] },
      }),
      rc("aws_db_instance.db", "aws_db_instance", ["update"], { before: { publicly_accessible: false, deletion_protection: true, storage_encrypted: true }, after: { publicly_accessible: true, deletion_protection: false, storage_encrypted: false } }),
      rc("aws_iam_policy.admin", "aws_iam_policy", ["create"], { after: { policy: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "*", Resource: "*" }] }) } }),
      rc("aws_security_group_rule.out", "aws_security_group_rule", ["create"], { after: { type: "egress", cidr_blocks: ["0.0.0.0/0"] } }),
      rc("aws_security_group.same", "aws_security_group", ["update"], { before: { ingress: [{ cidr_blocks: ["0.0.0.0/0"] }], name: "a" }, after: { ingress: [{ cidr_blocks: ["0.0.0.0/0"] }], name: "b" } }),
    ]);
    const rules = f.signals.map((s) => `${s.address}:${s.rule}`).sort();
    expect(rules).toEqual([
      "aws_db_instance.db:destroy-guard-off", "aws_db_instance.db:encryption-off", "aws_db_instance.db:public-access",
      "aws_iam_policy.admin:iam-wildcard", "aws_security_group.web:open-to-world",
    ]);
  });

  it("never reads a value Terraform marks sensitive", () => {
    const f = parse([rc("aws_security_group.x", "aws_security_group", ["create"], { after: { ingress: [{ cidr_blocks: ["0.0.0.0/0"] }] }, after_sensitive: { ingress: true } })]);
    expect(f.signals).toEqual([]);
  });

  it("names drift, an errored or targeted plan and many destroys", () => {
    const many = Array.from({ length: 10 }, (_, i) => rc(`aws_instance.n${i}`, "aws_instance", ["delete"]));
    const f = parse(many, { errored: true, resource_drift: [{ address: "aws_instance.web", change: { actions: ["update"] } }] });
    expect(f.signals.map((s) => s.rule).sort()).toEqual(["drift-found", "mass-destroy", "plan-incomplete"]);
    expect(f.errored).toBe(true);
    expect(f.drift).toEqual({ count: 1, addresses: ["aws_instance.web"] });
  });

  it("takes OpenTofu, a plan sent as text, a workspace and an environment", () => {
    const r = parseTfPlanUpload({ repository: "acme/infra", commit, tool: "tofu", workspace: "blue", environment: "Prod", plan: JSON.stringify({ format_version: "1.2", terraform_version: "1.8.0", resource_changes: [] }) });
    expect(r.ok && r.value).toMatchObject({ tool: "opentofu", workspace: "blue", environment: "prod", root: ".", toolVersion: "1.8.0" });
  });

  it("refuses what is not a plan, with the reason", () => {
    expect(parseTfPlanUpload({ ...upload([]), plan: { format_version: "1.0", values: {} } })).toEqual({ ok: false, error: "not_a_plan" });
    expect(parseTfPlanUpload({ ...upload([]), plan: undefined })).toEqual({ ok: false, error: "plan_missing" });
    expect(parseTfPlanUpload({ ...upload([]), commit: "abc" })).toEqual({ ok: false, error: "invalid_commit" });
    expect(parseTfPlanUpload({ ...upload([]), root: "../x" })).toEqual({ ok: false, error: "invalid_root" });
    expect(parseTfPlanUpload({ ...upload([]), tool: "pulumi" })).toEqual({ ok: false, error: "invalid_tool" });
    expect(normaliseRoot(undefined)).toBe(".");
  });

  it("tells data-holding resources from their settings", () => {
    expect(holdsData("aws_s3_bucket")).toBe(true);
    expect(holdsData("aws_s3_bucket_policy")).toBe(false);
    expect(holdsData("aws_db_subnet_group")).toBe(false);
    expect(holdsData("google_sql_database_instance")).toBe(true);
    expect(holdsData("aws_instance")).toBe(false);
  });
});

describe("judgeTfPlans", () => {
  const destroyDb = parse([rc("aws_db_instance.main", "aws_db_instance", ["delete"])]);
  const routine = parse([rc("aws_instance.web", "aws_instance", ["create"])]);

  it("is null when CI sent no plan", () => {
    expect(judgeTfPlans({ records: [], environment: null, now })).toBeNull();
  });

  it("says stop for a destroyed database, and the policy tags can soften or switch it off", () => {
    const stop = judgeTfPlans({ records: [record(destroyDb)], environment: null, now })!;
    expect(stop.verdict).toBe("stop");
    expect(stop.sentence).toBe("Terraform plan: 1 to destroy. The policy says stop: destroys a resource that holds data.");
    expect(judgeTfPlans({ records: [record(destroyDb)], environment: null, tags: ["tf-warn:data-destroyed"], now })!.verdict).toBe("look");
    const off = judgeTfPlans({ records: [record(destroyDb)], environment: null, tags: ["tf-off:data-destroyed"], now })!;
    expect(off.verdict).toBe("routine");
    expect(off.policy.off).toEqual(["data-destroyed"]);
  });

  it("never calls a clean plan safe and warns when it is old", () => {
    const r = judgeTfPlans({ records: [record(routine, "2026-12-10T10:00:00.000Z")], environment: null, now })!;
    expect(r.verdict).toBe("routine");
    expect(r.sentence).toContain("Nothing unusual found in what Terraform says it will do.");
    expect(r.sentence).toContain("more than a day old");
    expect(r.sentence).not.toMatch(/\bsafe\b/i);
  });

  it("uses only plans for this environment, and says when CI planned another one", () => {
    const staging = { ...destroyDb, environment: "staging" };
    const only = judgeTfPlans({ records: [record(staging)], environment: { slug: "prod", name: "Production" }, now })!;
    expect(only.verdict).toBe("not_checked");
    expect(only.sentence).toContain("for staging, not for Production");
    const mixed = judgeTfPlans({ records: [record(staging), record({ ...routine, environment: "prod" })], environment: { slug: "prod", name: "Production" }, now })!;
    expect(mixed.verdict).toBe("routine");
    expect(mixed.otherEnvironments).toEqual(["staging"]);
  });

  it("adds up several root folders and keeps the newest plan of each", () => {
    const a = { ...routine, root: "network" };
    const r = judgeTfPlans({ records: [record(a, "2026-12-12T09:00:00.000Z"), record({ ...destroyDb, root: "network" }, "2026-12-12T11:00:00.000Z"), record({ ...routine, root: "app" })], environment: null, now })!;
    expect(r.plans.map((p) => p.root)).toEqual(["app", "network"]);
    expect(r.counts.delete).toBe(1);
    expect(r.verdict).toBe("stop");
  });

  it("says OpenTofu when every plan came from it", () => {
    const r = judgeTfPlans({ records: [record({ ...routine, tool: "opentofu" })], environment: null, now })!;
    expect(r.sentence.startsWith("OpenTofu plan: 1 to create.")).toBe(true);
  });
});

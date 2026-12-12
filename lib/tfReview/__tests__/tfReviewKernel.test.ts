import { describe, expect, it } from "vitest";
import { hclBlocks, hclViews, isTerraformPath, reviewTerraform, tfPolicyFromTags } from "../tfReviewKernel";

const rules = (before: string | null, after: string | null, tags: string[] = [], path = "infra/main.tf") =>
  reviewTerraform({ files: [{ path, before, after }], tags })!;
const ids = (r: ReturnType<typeof rules>) => r.findings.map((f) => f.rule);

describe("Terraform change review: reading the files", () => {
  it("knows which files are Terraform", () => {
    expect(isTerraformPath("infra/main.tf")).toBe(true);
    expect(isTerraformPath("prod.tfvars")).toBe(true);
    expect(isTerraformPath("infra/main.tf.json")).toBe(true);
    expect(isTerraformPath("infra/.terraform/modules/x/main.tf")).toBe(false);
    expect(isTerraformPath("docs/tf.md")).toBe(false);
  });

  it("finds blocks past comments, strings with braces and heredocs", () => {
    const text = `# a { comment\nresource "aws_s3_bucket" "logs" {\n  bucket = "a-{b}-\${var.env}" // tail {\n  policy = <<-EOT\n    { "x": "}" }\n  EOT\n  tags = { team = "ops" }\n}\n/* block { */\nmodule "vpc" { source = "./vpc" }\n`;
    const v = hclViews(text)!;
    const blocks = hclBlocks(v.code, v.mask)!;
    expect(blocks.map((b) => [b.type, ...b.labels])).toEqual([["resource", "aws_s3_bucket", "logs"], ["module", "vpc"]]);
  });

  it("says not checked for a file it cannot parse, a JSON file, or one it did not fetch", () => {
    expect(rules(null, 'resource "a" "b" {\n  x = "never closes\n}\n')).toMatchObject({ verdict: "not_checked", files: [{ state: "not_checked" }] });
    expect(rules(null, "{}", [], "main.tf.json").files[0].note).toMatch(/JSON/);
    expect(rules(null, null).files[0].note).toMatch(/did not fetch/);
    expect(reviewTerraform({ files: [{ path: "a.tf", before: null, after: null, unreadable: "GitHub did not answer in time for this file." }] })!.sentence).toMatch(/by hand/);
  });
});

describe("Terraform change review: what the change introduces", () => {
  const sg = (cidr: string) => `resource "aws_security_group" "web" {\n  ingress {\n    from_port = 22\n    to_port = 22\n    cidr_blocks = [\n      "${cidr}"\n    ]\n  }\n  egress {\n    cidr_blocks = ["0.0.0.0/0"]\n  }\n}\n`;

  it("flags a rule newly open to the internet, with its port, and not one that already was", () => {
    const r = rules(sg("10.0.0.0/8"), sg("0.0.0.0/0"));
    expect(r.verdict).toBe("look");
    expect(r.findings[0]).toMatchObject({ rule: "open-to-world", address: "aws_security_group.web", why: "aws_security_group.web lets the whole internet in on port 22 (SSH)." });
    expect(ids(rules(sg("0.0.0.0/0"), sg("0.0.0.0/0").replace("22\n    to_port = 22", "22\n    to_port = 23")))).toEqual([]);
    // Egress to the world alone is not an opening.
    expect(ids(rules(null, 'resource "aws_security_group" "out" {\n  egress {\n    cidr_blocks = ["0.0.0.0/0"]\n  }\n}\n'))).toEqual([]);
  });

  it("stops on a written-in secret and never repeats its value", () => {
    const r = rules(null, 'resource "aws_db_instance" "main" {\n  username = "app"\n  password = "hunter2-very-secret"\n  storage_encrypted = true\n}\n');
    expect(r.verdict).toBe("stop");
    expect(r.findings[0]).toMatchObject({ rule: "secret-in-code", action: "block" });
    expect(JSON.stringify(r)).not.toContain("hunter2");
    // A reference, a placeholder or a name that is not a secret is fine.
    expect(ids(rules(null, 'resource "x_thing" "a" {\n  password = var.db_password\n  api_key = "changeme"\n  secret_name = "prod/db"\n}\n'))).toEqual([]);
  });

  it("reads written-in secrets in a variables file", () => {
    const r = rules('db_name = "app"\n', 'db_name = "app"\ndb_password = "correct-horse-battery"\n', [], "prod.tfvars");
    expect(r.findings).toEqual([expect.objectContaining({ rule: "secret-in-code", address: null, why: "prod.tfvars sets db_password to a written-in value." })]);
  });

  it("flags public access, wide permissions and encryption turned off only when new", () => {
    const before = 'resource "aws_db_instance" "main" {\n  publicly_accessible = false\n  storage_encrypted = true\n}\nresource "aws_iam_policy" "app" {\n  policy = jsonencode({ Statement = [{ Action = ["s3:GetObject"], Resource = "*" }] })\n}\n';
    const after = 'resource "aws_db_instance" "main" {\n  publicly_accessible = true\n  storage_encrypted = false\n}\nresource "aws_iam_policy" "app" {\n  policy = jsonencode({ Statement = [{ Action = "*", Resource = "*" }] })\n}\n';
    expect(ids(rules(before, after)).sort()).toEqual(["encryption-off", "iam-wildcard", "public-access"]);
    expect(ids(rules(after, after + "\n# only a comment\n"))).toEqual([]);
  });

  it("flags a guard against deletion taken away", () => {
    const before = 'resource "aws_s3_bucket" "data" {\n  lifecycle {\n    prevent_destroy = true\n  }\n}\nresource "aws_db_instance" "main" {\n  deletion_protection = true\n}\n';
    const after = 'resource "aws_s3_bucket" "data" {\n  force_destroy = true\n}\nresource "aws_db_instance" "main" {\n  deletion_protection = false\n  skip_final_snapshot = true\n}\n';
    const r = rules(before, after);
    expect(r.findings.filter((f) => f.rule === "destroy-guard-off").map((f) => f.why)).toEqual([
      "aws_db_instance.main turns deletion protection off.",
      "aws_db_instance.main would now be deleted without a final snapshot.",
      "aws_s3_bucket.data is no longer protected by prevent_destroy.",
      "aws_s3_bucket.data can now be deleted with everything in it (force_destroy).",
    ]);
  });

  it("flags a data resource taken out of the files, unless it moved or is kept", () => {
    const before = 'resource "aws_dynamodb_table" "orders" {\n  name = "orders"\n}\nresource "aws_cloudwatch_log_group" "x" {\n  name = "x"\n}\n';
    expect(rules(before, "").findings).toEqual([expect.objectContaining({ rule: "data-resource-removed", address: "aws_dynamodb_table.orders" })]);
    expect(ids(rules(before, 'moved {\n  from = aws_dynamodb_table.orders\n  to = aws_dynamodb_table.orders_v2\n}\nresource "aws_dynamodb_table" "orders_v2" {\n  name = "orders"\n}\n'))).toEqual([]);
    // Moved to another file in the same change: not removed.
    const moved = reviewTerraform({ files: [{ path: "a.tf", before, after: "" }, { path: "b.tf", before: null, after: before }] })!;
    expect(moved.findings).toEqual([]);
    expect(moved.blocks).toEqual({ added: 0, changed: 0, removed: 0 });
    // With a file V19 could not read, it cannot know the resource is gone.
    expect(reviewTerraform({ files: [{ path: "a.tf", before, after: "" }, { path: "b.tf", before: null, after: null, unreadable: "no" }] })!.findings).toEqual([]);
  });

  it("flags the state backend moving", () => {
    const tf = (backend: string) => `terraform {\n  required_version = ">= 1.6"\n  ${backend}\n}\n`;
    expect(rules(tf('backend "s3" {\n    bucket = "state"\n  }'), tf('backend "gcs" {\n    bucket = "state"\n  }')).findings[0]).toMatchObject({ rule: "state-backend", why: "The state moves from s3 to gcs." });
    expect(rules(tf('backend "s3" {\n    bucket = "state"\n  }'), tf("")).findings[0].why).toMatch(/falls back to a local file/);
    expect(ids(rules(tf('backend "s3" {\n    bucket = "state"\n  }'), tf('backend "s3" {\n    bucket = "state"\n  }').replace("1.6", "1.7")))).toEqual([]);
    expect(ids(rules(null, tf('backend "s3" {\n    bucket = "state"\n  }')))).toEqual([]);
  });

  it("flags modules from a new place or with no fixed version", () => {
    const mod = (body: string) => `module "vpc" {\n  ${body}\n}\n`;
    expect(ids(rules(null, mod('source = "terraform-aws-modules/vpc/aws"')))).toEqual(["module-unpinned"]);
    expect(ids(rules(null, mod('source = "terraform-aws-modules/vpc/aws"\n  version = "5.1.2"')))).toEqual([]);
    expect(ids(rules(null, mod('source = "git::https://github.com/acme/tf-vpc.git?ref=main"')))).toEqual(["module-unpinned"]);
    expect(ids(rules(null, mod('source = "git::https://github.com/acme/tf-vpc.git?ref=v1.4.0"')))).toEqual([]);
    expect(ids(rules(null, mod('source = "./modules/vpc"')))).toEqual([]);
    const r = rules(mod('source = "git::https://github.com/acme/tf-vpc.git?ref=v1.4.0"'), mod('source = "git::https://github.com/someone/tf-vpc.git?ref=v1.4.0"'));
    expect(r.findings).toEqual([expect.objectContaining({ rule: "module-moved", why: "module.vpc now comes from github.com/someone/tf-vpc instead of github.com/acme/tf-vpc." })]);
    // Already unpinned and only another attribute changed: not news.
    expect(ids(rules(mod('source = "terraform-aws-modules/vpc/aws"'), mod('source = "terraform-aws-modules/vpc/aws"\n  cidr = "10.0.0.0/16"')))).toEqual([]);
  });

  it("flags commands run during apply", () => {
    const r = rules('resource "null_resource" "x" {}\n', 'resource "null_resource" "x" {\n  provisioner "local-exec" {\n    command = "./deploy.sh"\n  }\n}\ndata "external" "who" {\n  program = ["bash", "who.sh"]\n}\n');
    expect(ids(r)).toEqual(["runs-command", "runs-command"]);
  });

  it("counts resources and modules and says it ran no plan", () => {
    const r = rules('resource "a_b" "one" {\n  x = 1\n}\nresource "a_b" "two" {\n  x = 1\n}\n', 'resource "a_b" "one" {\n  x = 2\n}\nresource "a_b" "three" {\n  x = 1\n}\n');
    expect(r.blocks).toEqual({ added: 1, changed: 1, removed: 1 });
    expect(r.verdict).toBe("routine");
    expect(r.sentence).toBe("Terraform: 1 file read, resources and modules in them: 1 added, 1 changed, 1 removed. Nothing unusual found in what the change adds; V19 ran no plan, so read the plan before applying.");
    expect(r.sentence).not.toMatch(/safe/i);
  });
});

describe("Terraform change review: environment policy", () => {
  it("reads tf- tags and ignores unknown rules", () => {
    const p = tfPolicyFromTags(["tf-off:module-unpinned", "TF-BLOCK:open-to-world", "tf-warn:secret-in-code", "tf-off:nope", "df-off:new-port"]);
    expect(p.off).toEqual(["module-unpinned"]);
    expect(p.changed).toEqual([{ rule: "secret-in-code", action: "warn" }, { rule: "open-to-world", action: "block" }]);
  });

  it("applies the policy to the verdict", () => {
    const after = 'resource "aws_security_group_rule" "in" {\n  type = "ingress"\n  cidr_blocks = ["0.0.0.0/0"]\n}\nmodule "m" {\n  source = "acme/m/aws"\n}\n';
    expect(rules(null, after).verdict).toBe("look");
    const strict = rules(null, after, ["tf-block:open-to-world", "tf-off:module-unpinned"]);
    expect(strict.verdict).toBe("stop");
    expect(ids(strict)).toEqual(["open-to-world"]);
    expect(strict.sentence).toMatch(/The policy says stop: opens a network rule to the whole internet\.$/);
  });
});

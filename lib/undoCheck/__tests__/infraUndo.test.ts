import { describe, expect, it } from "vitest";
import { readKubernetesChange, readTerraformChange } from "../infraUndo";
import { checkUndo } from "../undoKernel";

const tfRemoveDb = `@@ -1,6 +1,2 @@
-resource "aws_db_instance" "main" {
-  engine = "postgres"
-}
 resource "aws_iam_role" "app" {
 }`;

describe("Terraform", () => {
  it("flags a stateful resource removed from config", () => {
    const r = readTerraformChange(tfRemoveDb);
    expect(r.ops).toHaveLength(1);
    expect(r.ops[0]).toMatchObject({ kind: "destroys", object: "aws_db_instance.main", line: 1 });
  });
  it("ignores a stateless resource and a moved resource", () => {
    expect(readTerraformChange(`@@ -1,2 +1,1 @@\n-resource "aws_iam_role" "x" {\n-}`).ops).toHaveLength(0);
    const moved = `@@ -1,1 +1,5 @@\n-resource "aws_s3_bucket" "old" {\n+resource "aws_s3_bucket" "new" {\n+moved {\n+  from = aws_s3_bucket.old\n+}`;
    expect(readTerraformChange(moved).ops).toHaveLength(0);
  });
  it("calls a rename without a moved block a replacement", () => {
    const r = readTerraformChange(`@@ -1,1 +1,1 @@\n-resource "aws_s3_bucket" "old" {\n+resource "aws_s3_bucket" "new" {`);
    expect(r.ops[0].why).toContain("without a moved block");
    expect(r.ops[0].saferWay).toContain("moved block");
  });
  it("notes a removed prevent_destroy guard", () => {
    const r = readTerraformChange(`@@ -3,1 +3,0 @@\n-    prevent_destroy = true`);
    expect(r.ops[0].kind).toBe("unknown");
  });
});

describe("Kubernetes", () => {
  const pvc = `@@ -1,5 +0,0 @@\n-apiVersion: v1\n-kind: PersistentVolumeClaim\n-metadata:\n-  name: data\n-spec: {}`;
  it("flags a removed PVC", () => {
    const r = readKubernetesChange(pvc, true);
    expect(r.ops[0]).toMatchObject({ object: "PersistentVolumeClaim/data", kind: "destroys" });
  });
  it("leaves out a kept object and a Deployment", () => {
    const kept = `@@ -1,4 +1,4 @@\n-apiVersion: v1\n-kind: PersistentVolumeClaim\n-metadata:\n-  name: data\n+apiVersion: v1\n+kind: PersistentVolumeClaim\n+metadata:\n+  name: data`;
    expect(readKubernetesChange(kept, false).ops).toHaveLength(0);
    expect(readKubernetesChange(`@@ -1,4 +0,0 @@\n-apiVersion: apps/v1\n-kind: Deployment\n-metadata:\n-  name: web`, true).ops).toHaveLength(0);
  });
  it("does not check templated manifests", () => {
    expect(readKubernetesChange(`@@ -1,2 +1,2 @@\n-kind: Namespace\n+  name: {{ .Values.ns }}`, false).state).toBe("not_checked");
  });
});

describe("checkUndo with infrastructure", () => {
  it("reports a destroyed database even with no migrations", () => {
    const r = checkUndo({ files: [{ path: "infra/main.tf", status: "modified", patch: tfRemoveDb }], base: "abcdef1234" })!;
    expect(r.verdict).toBe("old_code_breaks");
    expect(r.sentence).toContain("aws_db_instance.main");
    expect(r.sentence).toContain("does not run a plan");
    expect(r.files[0].readAs).toBe("infra");
  });
  it("stays null when infrastructure only adds things", () => {
    expect(checkUndo({ files: [{ path: "main.tf", status: "modified", patch: `@@ -0,0 +1,1 @@\n+resource "aws_s3_bucket" "b" {` }], base: null })).toBeNull();
  });
  it("lists an unread Terraform file as not checked", () => {
    const r = checkUndo({ files: [{ path: "main.tf", status: "modified", patch: null }], base: null })!;
    expect(r.verdict).toBe("not_checked");
  });
});

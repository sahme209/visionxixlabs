import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { KUBE_LIVE_KINDS } from "../kubeLiveKernel";

const dir = join(process.cwd(), "deploy/kubernetes/v19-agent");
const read = (p: string) => readFileSync(join(dir, p), "utf8");

describe("V19 Kubernetes agent Helm chart", () => {
  it("chart and values parse", () => {
    expect(parse(read("Chart.yaml"))).toMatchObject({ apiVersion: "v2", name: "v19-agent" });
    expect(parse(read("values.yaml"))).toMatchObject({ existingSecret: "v19-agent", rbac: { namespaced: false } });
  });
  it("grants read only, never Secrets, pods/exec or a write verb", () => {
    const rules = read("templates/_helpers.tpl");
    expect(rules).not.toMatch(/secrets/);
    expect(rules).not.toMatch(/exec|create|update|patch|delete|escalate|bind|impersonate|"\*"/);
    expect([...rules.matchAll(/verbs: \[([^\]]+)\]/g)].every((m) => m[1] === "get, list")).toBe(true);
  });
  it("runs locked down and reads the key from a Secret", () => {
    const d = read("templates/deployment.yaml");
    for (const s of ["runAsNonRoot: true", "readOnlyRootFilesystem: true", "allowPrivilegeEscalation: false", "drop: [ALL]", "secretKeyRef"]) expect(d).toContain(s);
  });
  it("the agent script is valid, reads every kind V19 accepts and seals values before sending", () => {
    execFileSync(process.execPath, ["--check", join(dir, "files/agent.mjs")]);
    const agent = read("files/agent.mjs");
    for (const k of KUBE_LIVE_KINDS) expect(agent).toContain(`kind: "${k}"`);
    expect(agent).not.toMatch(/kind: "Secret"/);
    expect(agent).toContain("sha256:");
    expect(agent).toContain("/api/v1/kubernetes/agent/report");
  });
  it("ships the admission guard off by default, fail-open at the API server, with its rules in the ConfigMap", () => {
    execFileSync(process.execPath, ["--check", join(dir, "files/admission.mjs")]);
    expect(parse(read("values.yaml")).admission).toMatchObject({ enabled: false, mode: "warn", whenUnknown: "allow" });
    const t = read("templates/admission.yaml");
    for (const s of ["failurePolicy: Ignore", "sideEffects: None", "kubernetes.io/metadata.name", "genSignedCert", "{{- if .Values.admission.enabled }}"]) expect(t).toContain(s);
    expect(read("templates/configmap.yaml")).toContain("files/admission.mjs");
    expect(read("files/agent.mjs")).toContain('from "./admission.mjs"');
  });
});

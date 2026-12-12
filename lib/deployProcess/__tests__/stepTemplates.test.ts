import { describe, expect, it } from "vitest";
import { BUILT_IN_TEMPLATES, expandTemplate, findTemplate, templateUpdates, validateTemplate, type StepTemplate } from "../stepTemplates";
import { blankStep, hasErrors, validateProcess } from "../processKernel";

describe("built-in templates", () => {
  it("are valid, unique and expand to valid steps with their defaults", () => {
    const ids = new Set<string>();
    for (const t of BUILT_IN_TEMPLATES) {
      expect(validateTemplate(t), t.id).toEqual([]);
      expect(ids.has(t.id), t.id).toBe(false);
      ids.add(t.id);
      const values = Object.fromEntries(t.parameters.filter((p) => p.required && !p.default).map((p) => [p.name, p.type === "secret" ? "secret://KEY" : p.name === "URL" ? "https://example.test/health" : "x"]));
      const ex = expandTemplate(t, values);
      expect(ex.ok, t.id).toBe(true);
      if (!ex.ok) continue;
      const step = { ...blankStep(t.kind, "stp_template1", "s", t.name), ...ex.step.fields, ...(Object.keys(ex.step.env).length ? { env: ex.step.env } : {}), template: { id: t.id, version: t.version, parameters: values } };
      expect(hasErrors(validateProcess({ steps: [step] })), t.id).toBe(false);
    }
    expect(BUILT_IN_TEMPLATES.length).toBeGreaterThanOrEqual(15);
  });

  it("never pastes parameter values into the script text", () => {
    for (const t of BUILT_IN_TEMPLATES) if (t.script) expect(t.script.body, t.id).not.toMatch(/#\{\s*params\./);
  });
});

describe("expandTemplate", () => {
  const helm = findTemplate(BUILT_IN_TEMPLATES, "v19/helm-upgrade")!;
  it("passes values as environment variables and sensitive ones as secret references", () => {
    const ex = expandTemplate(helm, { RELEASE: "web", CHART: "./chart", NAMESPACE: "prod", KUBECONFIG_SECRET: "secret://KUBE_PROD" });
    expect(ex.ok && ex.step.env).toEqual({ V19_PARAM_RELEASE: "web", V19_PARAM_CHART: "./chart", V19_PARAM_NAMESPACE: "prod", V19_PARAM_KUBECONFIG_SECRET: "#{secrets.KUBE_PROD}" });
    expect(ex.ok && ex.step.secrets).toEqual(["KUBE_PROD"]);
  });
  it("refuses a pasted secret, a missing value and an unknown parameter", () => {
    const ex = expandTemplate(helm, { RELEASE: "web", CHART: "c", KUBECONFIG_SECRET: "apiVersion: v1", EXTRA: "1" });
    expect(ex.ok).toBe(false);
    if (!ex.ok) expect(ex.errors).toEqual(["Namespace is needed.", "Kubeconfig is sensitive: choose a V19 secret (secret://NAME), never paste the value.", "EXTRA isn't a parameter of Helm upgrade."]);
  });
  it("fills the health check address", () => {
    const ex = expandTemplate(findTemplate(BUILT_IN_TEMPLATES, "v19/http-health-check")!, { URL: "https://#{vars.HOST}/health" });
    expect(ex.ok && ex.step.fields.healthCheck?.url).toBe("https://#{vars.HOST}/health");
  });
});

describe("templateUpdates", () => {
  it("lists steps on an older version", () => {
    const v2: StepTemplate = { ...BUILT_IN_TEMPLATES[0]!, version: 2 };
    const step = { ...blankStep("script", "stp_abcdefgh", "s", "S"), template: { id: v2.id, version: 1, parameters: {} } };
    expect(templateUpdates([step], [...BUILT_IN_TEMPLATES, v2])).toEqual([{ stepSlug: "s", stepName: "S", templateId: v2.id, from: 1, to: 2, templateName: v2.name }]);
    expect(findTemplate([...BUILT_IN_TEMPLATES, v2], v2.id)?.version).toBe(2);
  });
});

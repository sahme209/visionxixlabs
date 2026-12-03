/**
 * Generic catalog symbols for integrations without a bundled vendor mark. Pure data shared by the
 * catalog logo and its tests: a generic symbol never implies a vendor logo or endorsement.
 */
export type GenericLogoKind = "gitops" | "monitoring" | "alerts" | "flags" | "ci" | "tickets" | "chat" | "security" | "secrets" | "registry" | "editor";
const BY_KIND: Readonly<Record<Exclude<GenericLogoKind, "editor">, readonly string[]>> = {
  gitops: ["flux", "backstage"],
  monitoring: ["sentry", "datadog", "prometheus", "newrelic", "honeycomb", "splunk_observability", "checkly", "elastic", "aws_cloudwatch", "azure_monitor"],
  alerts: ["opsgenie", "incidentio", "rootly", "splunk_oncall", "firehydrant", "grafana_oncall"],
  flags: ["launchdarkly", "unleash"],
  ci: ["jenkins", "circleci", "buildkite", "azure_pipelines", "terraform"],
  tickets: ["jira", "servicenow"],
  chat: ["teams"],
  security: ["trivy", "grype", "checkov", "kics", "opa", "owasp_zap", "kubelinter", "hadolint"],
  secrets: ["hashicorp_vault", "aws_secrets_manager", "azure_key_vault", "gcp_secret_manager"],
  registry: ["ecr", "acr", "gar"],
};
export const GENERIC_LOGO_LABEL: Readonly<Record<GenericLogoKind, string>> = {
  gitops: "GitOps", monitoring: "monitoring", alerts: "alerts", flags: "feature-flag", ci: "CI", tickets: "ticketing", chat: "chat", security: "security check", secrets: "secrets", registry: "container registry", editor: "editor",
};
/** The generic kind for an integration with no bundled mark; "editor" is the last-resort symbol. */
export function genericLogoKind(id: string): GenericLogoKind {
  for (const [kind, ids] of Object.entries(BY_KIND)) if (ids.includes(id)) return kind as GenericLogoKind;
  return "editor";
}

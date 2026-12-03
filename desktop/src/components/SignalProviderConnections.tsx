import { useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { desktopClient, type SignalConnectionState, type SignalProviderId } from "../lib/desktopClient";

/**
 * Read-only signal connections: GitOps controllers, incident tools, error tracking, monitoring and
 * feature flags. Connecting validates with one bounded read on the server and grants observation only:
 * nothing here can sync, page, resolve, mute or toggle. Secret fields are never pre-filled and are cleared
 * after every attempt.
 */
type Field = { name: string; label: string; secret?: boolean; optional?: boolean; placeholder?: string; options?: ReadonlyArray<{ value: string; label: string }> };
const REGION = [{ value: "us", label: "US" }, { value: "eu", label: "EU" }] as const;
export type SignalGroup = "Deploy & GitOps" | "Incidents & on-call" | "Errors & monitoring" | "Cloud alarms (no stored keys)" | "Feature flags" | "CI systems";
export const SIGNAL_GROUPS: readonly SignalGroup[] = ["Errors & monitoring", "Cloud alarms (no stored keys)", "Incidents & on-call", "Deploy & GitOps", "CI systems", "Feature flags"];
const GROUP: Record<SignalProviderId, SignalGroup> = {
  argo_cd: "Deploy & GitOps", flux: "Deploy & GitOps",
  pagerduty: "Incidents & on-call", opsgenie: "Incidents & on-call", incidentio: "Incidents & on-call", rootly: "Incidents & on-call", splunk_oncall: "Incidents & on-call", firehydrant: "Incidents & on-call", grafana_oncall: "Incidents & on-call",
  sentry: "Errors & monitoring", datadog: "Errors & monitoring", dynatrace: "Errors & monitoring", newrelic: "Errors & monitoring", honeycomb: "Errors & monitoring", prometheus: "Errors & monitoring", splunk_observability: "Errors & monitoring", checkly: "Errors & monitoring", elastic: "Errors & monitoring",
  aws_cloudwatch: "Cloud alarms (no stored keys)", azure_monitor: "Cloud alarms (no stored keys)",
  launchdarkly: "Feature flags", unleash: "Feature flags",
  jenkins: "CI systems", circleci: "CI systems", buildkite: "CI systems", azure_pipelines: "CI systems",
};
export const signalGroup = (id: SignalProviderId) => GROUP[id];
const REALMS = ["us0", "us1", "us2", "eu0", "eu1", "eu2", "jp0", "au0", "sg0"].map((v) => ({ value: v, label: v }));
export const SIGNAL_PROVIDER_FORMS: ReadonlyArray<{ id: SignalProviderId; label: string; purpose: string; note?: string; fields: readonly Field[] }> = [
  { id: "argo_cd", label: "Argo CD", purpose: "Which commit each application applied", fields: [{ name: "baseUrl", label: "Server URL", placeholder: "https://argocd.example.com" }, { name: "project", label: "Project", placeholder: "default" }, { name: "token", label: "Read-only token", secret: true }] },
  { id: "flux", label: "Flux", purpose: "Which revision each Kustomization applied", fields: [{ name: "baseUrl", label: "Kubernetes API URL", placeholder: "https://k8s.example.com" }, { name: "namespace", label: "Namespace", placeholder: "flux-system" }, { name: "token", label: "Read-only service account token", secret: true }] },
  { id: "pagerduty", label: "PagerDuty", purpose: "Open incidents beside deployments", fields: [{ name: "region", label: "Region", options: REGION }, { name: "token", label: "Read-only API key", secret: true }] },
  { id: "opsgenie", label: "Opsgenie", purpose: "Open alerts beside deployments", fields: [{ name: "region", label: "Region", options: REGION }, { name: "apiKey", label: "Read-only API key", secret: true }] },
  { id: "sentry", label: "Sentry", purpose: "New errors first seen in a release", fields: [{ name: "org", label: "Organization slug", placeholder: "acme" }, { name: "project", label: "Project slug", placeholder: "web" }, { name: "region", label: "Region", options: REGION }, { name: "token", label: "Token (project:read, event:read)", secret: true }] },
  { id: "datadog", label: "Datadog", purpose: "Monitor states for a service", fields: [{ name: "site", label: "Site", options: ["datadoghq.com", "us3.datadoghq.com", "us5.datadoghq.com", "datadoghq.eu", "ap1.datadoghq.com", "ddog-gov.com"].map((v) => ({ value: v, label: v })) }, { name: "tag", label: "Monitor tag", placeholder: "service:checkout" }, { name: "apiKey", label: "API key", secret: true }, { name: "appKey", label: "Application key (monitors_read)", secret: true }] },
  { id: "launchdarkly", label: "LaunchDarkly", purpose: "Flag state beside each release", fields: [{ name: "project", label: "Project key", placeholder: "default" }, { name: "environment", label: "Environment key", placeholder: "production" }, { name: "token", label: "Reader access token", secret: true }] },
  { id: "unleash", label: "Unleash", purpose: "Flag state for one environment", fields: [{ name: "baseUrl", label: "Unleash API URL", placeholder: "https://flags.example.com/api" }, { name: "token", label: "Client token", secret: true }] },
  { id: "incidentio", label: "incident.io", purpose: "Active incidents", fields: [{ name: "apiKey", label: "API key (read-only)", secret: true }] },
  { id: "rootly", label: "Rootly", purpose: "Open incidents", fields: [{ name: "token", label: "API token (read-only)", secret: true }] },
  { id: "dynatrace", label: "Dynatrace", purpose: "Open problems", fields: [{ name: "baseUrl", label: "Environment URL", placeholder: "https://abc12345.live.dynatrace.com" }, { name: "token", label: "Access token (problems.read)", secret: true }] },
  { id: "newrelic", label: "New Relic", purpose: "Open alert violations", fields: [{ name: "region", label: "Region", options: REGION }, { name: "apiKey", label: "User API key (NRAK-…)", secret: true }] },
  { id: "honeycomb", label: "Honeycomb", purpose: "Firing triggers", fields: [{ name: "dataset", label: "Dataset", placeholder: "production" }, { name: "region", label: "Region", options: REGION }, { name: "apiKey", label: "Configuration API key", secret: true }] },
  { id: "prometheus", label: "Prometheus or Grafana", purpose: "Firing and pending alerts", fields: [{ name: "baseUrl", label: "Prometheus API URL", placeholder: "https://prometheus-prod-01.grafana.net/api/prom" }, { name: "user", label: "User (Grafana Cloud instance ID; leave empty for a bearer token)", placeholder: "123456", optional: true }, { name: "label", label: "Only alerts with label (optional)", placeholder: "service=checkout", optional: true }, { name: "token", label: "Read token", secret: true }] },
  { id: "splunk_observability", label: "Splunk Observability Cloud", purpose: "Active detector incidents", fields: [{ name: "realm", label: "Realm", options: REALMS }, { name: "token", label: "API access token (read)", secret: true }] },
  { id: "checkly", label: "Checkly", purpose: "Failing and degraded synthetic checks", fields: [{ name: "accountId", label: "Account ID", placeholder: "00000000-0000-0000-0000-000000000000" }, { name: "apiKey", label: "User API key (read-only role)", secret: true }] },
  { id: "elastic", label: "Elastic", purpose: "Kibana alerting rule states", fields: [{ name: "baseUrl", label: "Kibana URL (optionally /s/<space>)", placeholder: "https://acme.kb.us-east-1.aws.elastic.cloud" }, { name: "tag", label: "Only rules with tag (optional)", placeholder: "service:checkout", optional: true }, { name: "apiKey", label: "API key (read alerting rules)", secret: true }] },
  { id: "aws_cloudwatch", label: "Amazon CloudWatch", purpose: "Alarm states, no stored keys", note: "Create an IAM role that trusts V19's issuer for the subject org:WORKSPACE_ID:release-signal:aws_cloudwatch and allows only cloudwatch:DescribeAlarms. Each read uses a fresh ten-minute token.", fields: [{ name: "region", label: "Region", placeholder: "us-east-1" }, { name: "roleArn", label: "Role ARN", placeholder: "arn:aws:iam::123456789012:role/v19-alarms" }, { name: "prefix", label: "Only alarms starting with (optional)", placeholder: "checkout-", optional: true }] },
  { id: "azure_monitor", label: "Azure Monitor", purpose: "Fired alerts, no stored keys", note: "Add a federated credential for the subject org:WORKSPACE_ID:release-signal:azure_monitor to an app registration with the Monitoring Reader role. Each read uses a fresh ten-minute token.", fields: [{ name: "tenantId", label: "Tenant ID" }, { name: "clientId", label: "Application (client) ID" }, { name: "subscriptionId", label: "Subscription ID" }, { name: "resourceGroup", label: "Only resource group (optional)", placeholder: "shop-prod", optional: true }] },
  { id: "splunk_oncall", label: "Splunk On-Call", purpose: "Open incidents", fields: [{ name: "apiId", label: "API ID" }, { name: "apiKey", label: "API key (read-only)", secret: true }] },
  { id: "firehydrant", label: "FireHydrant", purpose: "Active incidents", fields: [{ name: "token", label: "Bot token (read-only)", secret: true }] },
  { id: "grafana_oncall", label: "Grafana IRM (OnCall)", purpose: "Open alert groups", fields: [{ name: "baseUrl", label: "OnCall API URL", placeholder: "https://oncall-prod-us-central-0.grafana.net/oncall" }, { name: "token", label: "OnCall API token", secret: true }] },
  { id: "circleci", label: "CircleCI", purpose: "Workflows of the newest pipeline", fields: [{ name: "project", label: "Project slug", placeholder: "gh/acme/web" }, { name: "branch", label: "Branch", placeholder: "main" }, { name: "token", label: "Personal API token", secret: true }] },
  { id: "buildkite", label: "Buildkite", purpose: "Newest build per pipeline", fields: [{ name: "org", label: "Organization slug", placeholder: "acme" }, { name: "branch", label: "Only branch (optional)", placeholder: "main", optional: true }, { name: "token", label: "API token (read_builds)", secret: true }] },
  { id: "azure_pipelines", label: "Azure Pipelines", purpose: "Newest build per pipeline", fields: [{ name: "org", label: "Organization", placeholder: "acme" }, { name: "project", label: "Project", placeholder: "Online Shop" }, { name: "token", label: "Personal access token (Build: Read)", secret: true }] },
  { id: "jenkins", label: "Jenkins", purpose: "Jobs and their last build", fields: [{ name: "baseUrl", label: "Jenkins URL", placeholder: "https://ci.example.com" }, { name: "user", label: "User", placeholder: "v19-reader" }, { name: "token", label: "API token (Overall/Read, Job/Read)", secret: true }] },
];

export function SignalProviderConnections() {
  return (
    <section aria-labelledby="signal-providers-title" className="mt-8 rounded-2xl border border-white/[0.07] bg-white/[0.018] p-6">
      <div className="flex items-center gap-3">
        <Eye className="h-5 w-5 text-zinc-200" aria-hidden="true" />
        <div>
          <h2 id="signal-providers-title" className="text-base font-medium">Release signals</h2>
          <p className="mt-1 text-sm text-zinc-400">Read-only. V19 reads GitOps state, incidents, errors, monitors, cloud alarms, flags and CI results to show beside releases; it never syncs, pages, resolves, mutes, toggles or runs anything.</p>
        </div>
      </div>
      {SIGNAL_GROUPS.map((g) => (
        <div key={g} className="mt-6">
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">{g}</h3>
          <div className="mt-3 grid gap-3 lg:grid-cols-3">{SIGNAL_PROVIDER_FORMS.filter((p) => GROUP[p.id] === g).map((p) => <SignalCard key={p.id} provider={p} />)}</div>
        </div>
      ))}
    </section>
  );
}

function SignalCard({ provider }: { provider: (typeof SIGNAL_PROVIDER_FORMS)[number] }) {
  const [state, setState] = useState<SignalConnectionState | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(provider.fields.filter((f) => f.options).map((f) => [f.name, f.options![0].value])));
  const [busy, setBusy] = useState(false); const [notice, setNotice] = useState<string | null>(null);
  const acted = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => desktopClient.signalConnection(provider.id)).then((r) => {
      if (cancelled || acted.current || !r.ok) return;
      setState(r.data);
      const saved = r.data.settings ?? {};
      setValues((v) => ({ ...v, ...Object.fromEntries(Object.entries(saved).filter(([k]) => provider.fields.some((f) => f.name === k && !f.secret)).map(([k, val]) => [k, String(val === "de" ? "eu" : val)])) }));
    }).catch(() => { /* shown as not connected */ });
    return () => { cancelled = true; };
  }, [provider]);
  const complete = provider.fields.every((f) => f.optional || (values[f.name] ?? "").trim().length > 0);
  const clearSecrets = () => setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !provider.fields.some((f) => f.name === k && f.secret))));
  async function connect() {
    acted.current = true; setBusy(true); setNotice(null);
    try {
      const r = await desktopClient.saveSignalConnection(provider.id, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])));
      if (r.ok) { setState(r.data); setNotice(`Connected. ${r.data.inventoryCount ?? 0} found on the first read.`); } else setNotice(`Could not connect (${r.error ?? "error"}).`);
    } finally { clearSecrets(); setBusy(false); }
  }
  async function disconnect() {
    acted.current = true; setBusy(true); setNotice(null);
    try {
      const r = await desktopClient.disconnectSignalConnection(provider.id);
      if (r.ok) { setState({ provider: provider.id, status: "revoked", connected: false, authority: "observation_only" }); setNotice("Disconnected."); } else setNotice(`Could not disconnect (${r.error ?? "error"}).`);
    } finally { setBusy(false); }
  }
  const id = `signal-${provider.id}`;
  return (
    <article aria-labelledby={`${id}-title`} className="rounded-xl border border-white/[0.07] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h4 id={`${id}-title`} className="text-sm font-medium text-zinc-100">{provider.label}</h4>
        <span className={`text-xs ${state?.connected ? "text-emerald-300" : "text-zinc-500"}`}>{state?.connected ? "Connected · read-only" : "Not connected"}</span>
      </div>
      <p className="mt-1 text-xs text-zinc-500">{provider.purpose}</p>
      {provider.note && <p className="mt-2 text-xs leading-5 text-zinc-400">{provider.note}</p>}
      {provider.fields.map((f) => (
        <div key={f.name}>
          <label htmlFor={`${id}-${f.name}`} className="mt-3 block text-xs text-zinc-400">{f.label}</label>
          {f.options
            ? <select id={`${id}-${f.name}`} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm">{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            : <input id={`${id}-${f.name}`} type={f.secret ? "password" : "text"} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} placeholder={f.placeholder} autoComplete="off" spellCheck={false} className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm" />}
        </div>))}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy || !complete} onClick={() => void connect()} className="btn-primary">{busy ? "Validating…" : state?.connected ? "Replace" : "Connect read-only"}</button>
        {state?.connected && <button type="button" disabled={busy} onClick={() => void disconnect()} className="btn-secondary">Disconnect</button>}
      </div>
      {notice && <p role="status" className="mt-3 text-xs text-zinc-400">{notice}</p>}
    </article>
  );
}

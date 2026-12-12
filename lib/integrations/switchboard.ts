/**
 * Switchboard: a workspace's integrations drawn as plugs on the path a change takes. Pure layout, no I/O.
 *
 * The line through the middle is the path of a change: Source, Build and test, Approve, Deploy, Watch.
 * Each connected tool is plugged in at the step where it works. Above the line it tells V19 things
 * (read-only signals); below the line V19 does things in it. A tool that does both has a plug on each
 * side. Tools that are offered but not connected are only counted ("3 more can plug in here"), so this
 * never becomes a wall of logos.
 *
 * Drawn by switchboardRender.ts on the cockpit Integrations page, from the connection rows that page
 * already reads. Each plug opens a close-up (sbCloseUp): the recorded moments of that connection, to
 * the second, and what the tool does on the path.
 */
import { buildCloseUp, type CloseUp, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";

export type SbStation = "source" | "build" | "approve" | "deploy" | "watch";
export type SbRole = "tells" | "acts" | "both";
export type SbTone = "ok" | "attention" | "bad";

export const SB_STATIONS: ReadonlyArray<{ id: SbStation; label: string }> = [
  { id: "source", label: "Source" },
  { id: "build", label: "Build and test" },
  { id: "approve", label: "Approve" },
  { id: "deploy", label: "Deploy" },
  { id: "watch", label: "Watch" },
];

export interface SbProvider { name: string; station: SbStation; role: SbRole }

/** Every tool the Integrations page can connect, and where it works. Names match the page's own labels. */
export const SB_PROVIDERS: Readonly<Record<string, SbProvider>> = {
  github: { name: "GitHub", station: "source", role: "both" },
  forgejo: { name: "V19 Code", station: "source", role: "both" },
  jenkins: { name: "Jenkins", station: "build", role: "tells" },
  circleci: { name: "CircleCI", station: "build", role: "tells" },
  buildkite: { name: "Buildkite", station: "build", role: "tells" },
  azure_pipelines: { name: "Azure Pipelines", station: "build", role: "tells" },
  slack: { name: "Slack", station: "approve", role: "acts" },
  teams: { name: "Microsoft Teams", station: "approve", role: "acts" },
  linear: { name: "Linear", station: "approve", role: "both" },
  aws: { name: "AWS", station: "deploy", role: "acts" },
  azure: { name: "Azure", station: "deploy", role: "acts" },
  gcp: { name: "Google Cloud", station: "deploy", role: "acts" },
  airflow: { name: "Apache Airflow", station: "deploy", role: "both" },
  argo_cd: { name: "Argo CD", station: "deploy", role: "tells" },
  flux: { name: "Flux", station: "deploy", role: "tells" },
  launchdarkly: { name: "LaunchDarkly", station: "deploy", role: "tells" },
  unleash: { name: "Unleash", station: "deploy", role: "tells" },
  pagerduty: { name: "PagerDuty", station: "watch", role: "tells" },
  opsgenie: { name: "Opsgenie", station: "watch", role: "tells" },
  incidentio: { name: "incident.io", station: "watch", role: "tells" },
  rootly: { name: "Rootly", station: "watch", role: "tells" },
  splunk_oncall: { name: "Splunk On-Call", station: "watch", role: "tells" },
  firehydrant: { name: "FireHydrant", station: "watch", role: "tells" },
  grafana_oncall: { name: "Grafana IRM", station: "watch", role: "tells" },
  sentry: { name: "Sentry", station: "watch", role: "tells" },
  datadog: { name: "Datadog", station: "watch", role: "tells" },
  prometheus: { name: "Prometheus", station: "watch", role: "tells" },
  dynatrace: { name: "Dynatrace", station: "watch", role: "tells" },
  newrelic: { name: "New Relic", station: "watch", role: "tells" },
  honeycomb: { name: "Honeycomb", station: "watch", role: "tells" },
  splunk_observability: { name: "Splunk Observability", station: "watch", role: "tells" },
  checkly: { name: "Checkly", station: "watch", role: "tells" },
  elastic: { name: "Elastic", station: "watch", role: "tells" },
  statuspage: { name: "Statuspage", station: "watch", role: "tells" },
  terraform_cloud: { name: "HCP Terraform", station: "deploy", role: "tells" },
  bugsnag: { name: "Bugsnag", station: "watch", role: "tells" },
  sumologic: { name: "Sumo Logic", station: "watch", role: "tells" },
  sonarcloud: { name: "SonarCloud", station: "watch", role: "tells" },
  rollbar: { name: "Rollbar", station: "watch", role: "tells" },
  aws_cloudwatch: { name: "Amazon CloudWatch alarms", station: "watch", role: "tells" },
  azure_monitor: { name: "Azure Monitor", station: "watch", role: "tells" },
};

export interface SbConnection {
  provider: string;
  tone: SbTone;
  /** The connection's state in plain words, e.g. "Connected", "Check overdue". */
  state: string;
  /** Recorded moments of this connection (connected, last checked, revoked), for its close-up. ISO times. */
  moments?: readonly SbMoment[];
}
export interface SbMoment { at: string | null; label: string; tone?: CloseUpTone }
/** What one plug opens. Turned into a close-up by sbCloseUp. */
export interface SbDetail { title: string; kicker: string; tone: CloseUpTone; steps: CloseUpStepInput[]; station: string; role: SbRole; state: string }

export interface SbInput {
  /** Connected tools only. Anything in SB_PROVIDERS that is not listed counts as "can plug in". */
  connections: readonly SbConnection[];
  width?: number;
}

export interface SbPlug { key: string; provider: string; name: string; side: "tells" | "acts"; tone: SbTone; state: string; x: number; y: number; width: number; trunkX: number }
export interface SbStationScene { id: SbStation; label: string; x: number; available: number; tellsTop: number | null; actsBottom: number | null; hiddenTells: number; hiddenActs: number }
export interface SbAttention { provider: string; name: string; tone: SbTone; state: string }
export interface SbScene {
  width: number; height: number; spineY: number; x0: number; x1: number;
  stations: SbStationScene[]; plugs: SbPlug[]; attention: SbAttention[];
  connected: number; available: number; headline: string;
  /** Keyed by provider. */
  details: Record<string, SbDetail>;
}

export const SB_ROW = 36;
export const SB_FIRST = 58;
/** Most plugs drawn on one side of one step; the rest are counted beside the trunk. */
export const SB_MAX_PER_SIDE = 6;
const TONE_ORDER: Record<SbTone, number> = { bad: 0, attention: 1, ok: 2 };

export function buildSwitchboard(input: SbInput): SbScene {
  const width = input.width ?? 1040;
  const seen = new Set<string>();
  const connections = input.connections.filter((c) => SB_PROVIDERS[c.provider] && !seen.has(c.provider) && seen.add(c.provider));
  const perStation = SB_STATIONS.map((station) => {
    const mine = connections.filter((c) => SB_PROVIDERS[c.provider].station === station.id)
      .sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || SB_PROVIDERS[a.provider].name.localeCompare(SB_PROVIDERS[b.provider].name));
    return {
      station,
      tells: mine.filter((c) => SB_PROVIDERS[c.provider].role !== "acts"),
      acts: mine.filter((c) => SB_PROVIDERS[c.provider].role !== "tells"),
      available: Object.entries(SB_PROVIDERS).filter(([id, p]) => p.station === station.id && !seen.has(id)).length,
    };
  });
  const rowsUp = Math.max(1, ...perStation.map((s) => Math.min(SB_MAX_PER_SIDE, s.tells.length)));
  const rowsDown = Math.max(1, ...perStation.map((s) => Math.min(SB_MAX_PER_SIDE, s.acts.length)));
  const spineY = 34 + SB_FIRST + (rowsUp - 1) * SB_ROW + 18;
  const height = spineY + SB_FIRST + (rowsDown - 1) * SB_ROW + 18 + 34;
  const x0 = 24, x1 = width - 24;
  const pitch = (x1 - x0) / SB_STATIONS.length;

  const plugs: SbPlug[] = [];
  const stations: SbStationScene[] = perStation.map((entry, index) => {
    const x = x0 + pitch * index + 28;
    const place = (list: readonly SbConnection[], side: "tells" | "acts") => {
      const shown = list.slice(0, SB_MAX_PER_SIDE);
      shown.forEach((c, row) => {
        const name = SB_PROVIDERS[c.provider].name;
        const y = side === "tells" ? spineY - SB_FIRST - row * SB_ROW : spineY + SB_FIRST + row * SB_ROW;
        plugs.push({ key: `${c.provider}:${side}`, provider: c.provider, name, side, tone: c.tone, state: c.state, x: x + 18, y, width: Math.min(pitch - 28, Math.round(name.length * 6.6) + 34), trunkX: x });
      });
      return shown.length;
    };
    const up = place(entry.tells, "tells"), down = place(entry.acts, "acts");
    return {
      id: entry.station.id, label: entry.station.label, x, available: entry.available,
      tellsTop: up ? spineY - SB_FIRST - (up - 1) * SB_ROW : null,
      actsBottom: down ? spineY + SB_FIRST + (down - 1) * SB_ROW : null,
      hiddenTells: entry.tells.length - up, hiddenActs: entry.acts.length - down,
    };
  });

  const attention = connections.filter((c) => c.tone !== "ok").sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])
    .map((c) => ({ provider: c.provider, name: SB_PROVIDERS[c.provider].name, tone: c.tone, state: c.state }));
  const connected = connections.length;
  const available = Object.keys(SB_PROVIDERS).length - connected;
  const details: Record<string, SbDetail> = {};
  for (const c of connections) {
    const p = SB_PROVIDERS[c.provider];
    const station = SB_STATIONS.find((st) => st.id === p.station)!.label;
    details[c.provider] = {
      title: p.name, kicker: `${station} · ${c.state}`, tone: c.tone === "ok" ? "ok" : c.tone === "bad" ? "bad" : "wait", station, role: p.role, state: c.state,
      steps: (c.moments ?? []).filter((m) => m.at).map((m) => ({ at: m.at, label: m.label, tone: m.tone })),
    };
  }
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return {
    width, height, spineY, x0, x1, stations, plugs, attention, connected, available, details,
    headline: connected === 0 ? "Nothing is plugged in yet" : `${plural(connected, "tool", "tools")} plugged in${attention.length ? `, ${plural(attention.length, "needs", "need")} attention` : ""}`,
  };
}

const SB_ROLE_WORDS: Record<SbRole, string> = {
  tells: "Tells V19 things. V19 never acts in it.",
  acts: "V19 acts in it, under your approval rules.",
  both: "Tells V19 things, and V19 acts in it under your approval rules.",
};

/** The close-up for one plugged-in tool: each recorded moment of the connection, and what it does on the path. */
/** The close-up's button: what the viewer goes to that tool's row to do. */
export function sbGoToLabel(tone: SbTone): string {
  return tone === "bad" ? "Reconnect it" : tone === "attention" ? "Check this connection" : "Go to its settings";
}

export function sbCloseUp(scene: SbScene, provider: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[provider];
  if (!d) return null;
  return buildCloseUp({
    id: provider, title: d.title, kicker: d.kicker, tone: d.tone, steps: d.steps, now, timeZone,
    facts: [
      { label: "Works at", value: d.station },
      { label: "What it does", value: SB_ROLE_WORDS[d.role] },
      { label: "State now", value: d.state },
      d.steps.length === 0 && { label: "Recorded moments", value: "None recorded for this connection" },
    ],
  });
}

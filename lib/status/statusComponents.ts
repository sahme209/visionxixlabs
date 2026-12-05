/**
 * The public status components by id (pure). Kept in step with lib/status/publicStatusBuilder.ts
 * by lib/status/__tests__/maintenance.test.ts, so maintenance windows can only name real ones.
 */
export const STATUS_COMPONENTS = {
  outbound_channel: "Slack and Teams notifications",
  billing_plane: "Billing",
  cron_self_heal: "Background jobs",
  agi_spine: "Agent runtime",
  ai_provider: "AI models",
  autonomy_loop: "Agent activity",
} as const;

export type StatusComponentId = keyof typeof STATUS_COMPONENTS;
export const STATUS_COMPONENT_IDS = Object.keys(STATUS_COMPONENTS) as StatusComponentId[];
export const componentLabel = (id: string): string => (STATUS_COMPONENTS as Record<string, string>)[id] ?? id;

const INCIDENT_STATUS_TEXT: Record<string, string> = { investigating: "Investigating", identified: "Cause identified", monitoring: "Monitoring a fix", resolved: "Resolved" };
const INCIDENT_IMPACT_TEXT: Record<string, string> = { none: "No impact", minor: "Minor impact", major: "Major impact", critical: "Critical impact" };
const capitalise = (v: string) => (v ? v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, " ") : v);
/** How an incident or update status reads to a customer ("monitoring" → "Monitoring a fix"). */
export const incidentStatusText = (status: string): string => INCIDENT_STATUS_TEXT[status] ?? capitalise(status);
/** How an incident's impact reads to a customer ("minor" → "Minor impact"). */
export const incidentImpactText = (impact: string): string => INCIDENT_IMPACT_TEXT[impact] ?? `${capitalise(impact)} impact`;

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

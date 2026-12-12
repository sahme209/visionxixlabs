/**
 * Words for the connector marketplace, shared by desktop Apps & Skills → Connectors and the cockpit's
 * Apps & Skills → Connectors so both apps say the same thing. Pure data: no React, server or native imports.
 */
export type ConnectorModeId = "allowed" | "reads" | "ask" | "blocked";
export type ConnectorStateId = "connected" | "not_connected" | "needs_reconnect" | "pending_sign_in" | "blocked";
export type ConnectorStatusId = "tested" | "official" | "community";

export const CONNECTOR_CATEGORIES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "work", label: "Work & docs" }, { id: "communication", label: "Email & chat" }, { id: "code", label: "Code & CI" },
  { id: "cloud", label: "Cloud & hosting" }, { id: "data", label: "Databases & data" }, { id: "monitoring", label: "Monitoring & incidents" },
  { id: "business", label: "Payments, CRM & automation" }, { id: "design", label: "Design & content" }, { id: "research", label: "Search & research" },
  { id: "open_source", label: "Open source" },
];
export const CONNECTOR_STATUS_LABEL: Record<ConnectorStatusId, string> = { tested: "Tested", official: "Official · preview", community: "Community" };
export const CONNECTOR_STATUS_HELP: Record<ConnectorStatusId, string> = {
  tested: "V19 tested it live: a real connection and a real call, with a real account where the service needs one.",
  official: "Run by the vendor and listed in the official MCP registry. V19 hasn't tested it live yet.",
  community: "Open-source server that runs on your own computer. Review its source before using it.",
};
/** In the order an admin reads them: the safe default first. */
export const CONNECTOR_MODE_OPTIONS: ReadonlyArray<{ id: ConnectorModeId; label: string; help: string }> = [
  { id: "reads", label: "Reads only", help: "Reading runs. Changes wait for a person's approval." },
  { id: "ask", label: "Ask every time", help: "Every call waits for a person's approval." },
  { id: "allowed", label: "Allowed", help: "Approved tools run when the Agent calls them." },
  { id: "blocked", label: "Blocked", help: "Nobody can connect it and the Agent can't use it." },
];
export type ToolRuleId = "on" | "ask" | "off";
export interface ToolView { name: string; readOnly: boolean; rule: ToolRuleId }
/** Per-tool rules on top of the connector's rule, in the order they show as a three-way switch. */
export const TOOL_RULE_OPTIONS: ReadonlyArray<{ id: ToolRuleId; label: string; help: string }> = [
  { id: "on", label: "On", help: "Follows the connector's rule." },
  { id: "ask", label: "Ask", help: "Every call to this tool waits for a person." },
  { id: "off", label: "Off", help: "The Agent can't call this tool." },
];
/** "12 tools · 3 ask · 1 off", or just the count when every tool follows the connector's rule. */
export function toolRuleSummary(tools: readonly ToolView[]): string {
  const ask = tools.filter((t) => t.rule === "ask").length, off = tools.filter((t) => t.rule === "off").length;
  return [`${tools.length} tool${tools.length === 1 ? "" : "s"}`, ...(ask ? [`${ask} ask`] : []), ...(off ? [`${off} off`] : [])].join(" · ");
}
export const CONNECTOR_STATE_LABEL: Record<ConnectorStateId, string> = {
  connected: "Connected", not_connected: "Not connected", needs_reconnect: "Needs reconnecting", pending_sign_in: "Waiting for sign-in", blocked: "Blocked by admin",
};
const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only workspace owners and admins can change connectors.",
  connector_blocked: "An admin blocked this connector.",
  connector_limit_reached: "This workspace has 50 connectors. Remove one to add another.",
  token_invalid: "That doesn't look like an API token. Paste the token itself, without spaces.",
  url_invalid: "Use the server's https address, without a username or password in it.",
  connectors_rate_limited: "Too many changes in a short time. Wait a minute and try again.",
  desktop_session_required: "Sign in to V19 again to manage connectors.",
  workspace_membership_required: "Sign in to this workspace again to manage connectors.",
  tool_unknown: "That tool isn't on this server any more. Check the connection again.",
  rule_invalid: "Choose On, Ask or Off.",
};
/** Plain words for a connector error code; never shows a raw code. */
export function connectorErrorText(error: string): string {
  return ERRORS[error] ?? (error.startsWith("check_") || error === "token_refused" ? "The service didn't accept the connection. Check the token or try again." : error.includes(" ") ? error : "Connectors couldn't be reached. Try again.");
}

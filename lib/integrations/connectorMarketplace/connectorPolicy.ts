/**
 * Admin control over what the Agent may do with each connector. Pure decisions, no I/O.
 *
 * Modes, set per connector by an owner or admin:
 * - "allowed": every tool an admin approved runs when the Agent calls it.
 * - "reads":   read-only tools run; anything that can change data becomes a proposal a person
 *              approves first. This is the default: free to look, gated to change.
 * - "ask":     every call becomes a proposal a person approves first.
 * - "blocked": nobody can connect it and the Agent cannot call it.
 *
 * A tool counts as read-only only when its server marks it readOnlyHint and not destructiveHint,
 * or (when the server gives no hints at all) its name starts with a plain read verb. Anything
 * unclear is treated as a change.
 */

export type ConnectorMode = "allowed" | "reads" | "ask" | "blocked";
export const CONNECTOR_MODES: readonly ConnectorMode[] = ["allowed", "reads", "ask", "blocked"];
export const DEFAULT_CONNECTOR_MODE: ConnectorMode = "reads";

export const CONNECTOR_MODE_LABELS: Record<ConnectorMode, { label: string; detail: string }> = {
  allowed: { label: "Allowed", detail: "Approved tools run when the Agent calls them." },
  reads: { label: "Reads only", detail: "Reading runs; changes wait for a person's approval." },
  ask: { label: "Ask every time", detail: "Every call waits for a person's approval." },
  blocked: { label: "Blocked", detail: "Nobody can connect it and the Agent can't use it." },
};

export function isConnectorMode(value: unknown): value is ConnectorMode {
  return typeof value === "string" && (CONNECTOR_MODES as readonly string[]).includes(value);
}

/**
 * The mode when an admin hasn't set one. Servers added in Control → MCP before the marketplace had
 * each tool approved one by one, so they keep running those tools ("allowed"); everything added
 * through the marketplace starts at "reads".
 */
export function defaultModeFor(row: { catalogId?: string | null; registryName: string }): ConnectorMode {
  return row.catalogId || row.registryName.startsWith("custom/") ? DEFAULT_CONNECTOR_MODE : "allowed";
}

/** The policy key for a server row: its catalog id, or its registry name for custom servers. */
export function connectorPolicyKey(row: { catalogId?: string | null; registryName: string }): string {
  return row.catalogId ? row.catalogId : `mcp:${row.registryName}`;
}

export interface ToolAnnotations { readOnlyHint?: unknown; destructiveHint?: unknown }

const READ_VERB = /^(get|list|search|read|fetch|find|describe|lookup|view|show|count|retrieve)(_|-|[A-Z]|$)/;

/** Which listed tools are read-only, from the server's tool annotations or (without any) the name. */
export function readOnlyToolNames(tools: Array<{ name: string; annotations?: ToolAnnotations | null }>): string[] {
  const anyHints = tools.some((t) => t.annotations && (typeof t.annotations.readOnlyHint === "boolean" || typeof t.annotations.destructiveHint === "boolean"));
  return tools.filter((t) => {
    const a = t.annotations ?? {};
    if (anyHints) return a.readOnlyHint === true && a.destructiveHint !== true;
    return READ_VERB.test(t.name);
  }).map((t) => t.name);
}

export type ToolCallDecision = "run" | "needs_approval" | "blocked";

/**
 * A per-tool rule an owner or admin sets on top of the connector's mode:
 * - "on":  the tool follows the connector's mode;
 * - "ask": every call to this tool waits for a person, whatever the mode;
 * - "off": the Agent can't call this tool (it is left out of allowedTools, and stays out after a re-check).
 */
export type ToolRule = "on" | "ask" | "off";
export const TOOL_RULES: readonly ToolRule[] = ["on", "ask", "off"];
export const TOOL_RULE_LABELS: Record<ToolRule, string> = { on: "On", ask: "Ask", off: "Off" };
export function isToolRule(value: unknown): value is ToolRule {
  return typeof value === "string" && (TOOL_RULES as readonly string[]).includes(value);
}

/** The rule for one tool on a stored server row. */
export function toolRuleOf(row: { allowedTools: readonly string[]; askTools?: readonly string[] | null }, tool: string): ToolRule {
  if (!row.allowedTools.includes(tool)) return "off";
  return row.askTools?.includes(tool) ? "ask" : "on";
}

/**
 * The tools approved for the Agent after a fresh check: every tool the server lists now, except ones an
 * admin switched off before (they were listed but not approved). A tool that is new since the last check
 * starts on, like the rest of the connector.
 */
export function approvedAfterCheck(previous: { toolNames: readonly string[]; allowedTools: readonly string[] } | null, tools: readonly string[]): string[] {
  const off = new Set(previous ? previous.toolNames.filter((t) => !previous.allowedTools.includes(t)) : []);
  return tools.filter((t) => !off.has(t));
}

/** What happens when the Agent calls one approved tool on a connector in this mode. */
export function decideToolCall(input: { mode: ConnectorMode; tool: string; readOnlyTools: readonly string[]; askTools?: readonly string[] | null }): ToolCallDecision {
  if (input.mode === "blocked") return "blocked";
  if (input.askTools?.includes(input.tool)) return "needs_approval";
  if (input.mode === "allowed") return "run";
  if (input.mode === "reads") return input.readOnlyTools.includes(input.tool) ? "run" : "needs_approval";
  return "needs_approval";
}

/** Only owners and admins connect, disconnect and set modes; members may ask an admin to add one. */
export function canManageConnectors(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

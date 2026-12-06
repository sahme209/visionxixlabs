/**
 * find_connector: lets the Agent suggest the right connector at the moment it needs one
 * ("Connect Jira to read this ticket"). Read-only: it searches the catalog and reports whether the
 * workspace already connected each match, and where a person connects it. It connects nothing.
 */
import { CONNECTOR_STATUS_LABELS, findConnector, searchConnectors, type ConnectorCatalogEntry } from "./catalog";
import { defaultModeFor, isConnectorMode, CONNECTOR_MODE_LABELS, type ConnectorMode } from "./connectorPolicy";

interface Row { registryName: string; catalogId?: string | null; enabled: boolean; lastCheckOutcome?: string | null }
export interface FinderRepo {
  workspaceMcpServer: { findMany(args: { where: { organizationId: string }; select: Record<string, true>; take: number }): Promise<Row[]> };
  workspaceConnectorPolicy?: { findMany(args: { where: { organizationId: string }; select: { connectorKey: true; mode: true }; take: number }): Promise<Array<{ connectorKey: string; mode: string }>> };
}

function whereToConnect(entry: ConnectorCatalogEntry): string {
  const c = entry.connection;
  if (c.kind === "remote") return "Apps & Skills → Connectors in the V19 desktop app (an admin connects it once for the workspace).";
  if (c.kind === "via") return `Through the ${findConnector(c.via)?.name ?? c.via} connector: connect it in Apps & Skills → Connectors, then turn on the ${entry.name} actions in that service.`;
  if (c.kind === "local") return "Runs on a person's own computer. Not available to the cloud Agent yet; an admin can review its source.";
  if (c.destination === "apps") return "Apps & Skills → Apps in the V19 desktop app.";
  if (c.destination.startsWith("settings:")) return "Settings in the V19 desktop app.";
  return "Integrations in the V19 cockpit (Control → Integrations).";
}

export async function findConnectorForAgent(repo: FinderRepo, organizationId: string, args: unknown) {
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some((k) => k !== "query")) return { ok: false as const, error: "invalid_connector_query" };
  const query = (args as { query?: unknown }).query;
  if (typeof query !== "string" || !query.trim() || query.length > 200) return { ok: false as const, error: "invalid_connector_query" };
  // Connectors the Agent itself can use (hosted servers, or through one) come before V19's own
  // built-in connections and computer-only servers; the search order holds within each group.
  const usable = (e: ConnectorCatalogEntry) => (e.connection.kind === "remote" || e.connection.kind === "via" ? 0 : 1);
  const matches = searchConnectors(query, { limit: 8 }).map((e, i) => ({ e, i })).sort((a, b) => usable(a.e) - usable(b.e) || a.i - b.i).slice(0, 5).map((x) => x.e);
  let rows: Row[] = []; let modes = new Map<string, ConnectorMode>();
  try {
    const [r, p] = await Promise.all([
      repo.workspaceMcpServer.findMany({ where: { organizationId }, select: { registryName: true, catalogId: true, enabled: true, lastCheckOutcome: true }, take: 50 }),
      repo.workspaceConnectorPolicy?.findMany({ where: { organizationId }, select: { connectorKey: true, mode: true }, take: 500 }) ?? Promise.resolve([]),
    ]);
    rows = r; modes = new Map(p.flatMap((x) => (isConnectorMode(x.mode) ? [[x.connectorKey, x.mode] as const] : [])));
  } catch { return { ok: false as const, error: "connectors_unavailable" }; }
  return { ok: true as const, result: { kind: "connector_suggestions", note: "Suggest the best match to the person in one sentence, naming where they connect it. Never claim a connector is connected unless state is connected.", connectors: matches.map((entry) => {
    const row = rows.find((r) => r.catalogId === entry.id);
    const mode = modes.get(entry.id) ?? (row ? defaultModeFor(row) : "reads");
    const state = mode === "blocked" ? "blocked_by_admin" : row?.enabled ? "connected" : row?.lastCheckOutcome === "pending_sign_in" ? "waiting_for_sign_in" : row ? "needs_reconnect" : "not_connected";
    return { id: entry.id, name: entry.name, publisher: entry.publisher, summary: entry.summary, label: CONNECTOR_STATUS_LABELS[entry.status].label, state,
      adminRule: CONNECTOR_MODE_LABELS[mode].label, ...(row?.enabled ? { server: row.registryName } : { whereToConnect: whereToConnect(entry) }) };
  }) } };
}

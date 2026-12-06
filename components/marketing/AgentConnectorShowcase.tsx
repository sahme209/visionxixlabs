import Link from "next/link";
import { CONNECTOR_CATALOG, CONNECTOR_CATEGORIES, CONNECTOR_STATUS_LABELS } from "@/lib/integrations/connectorMarketplace/catalog";

/**
 * Public list of the services the V19 Agent can connect to, straight from the connector catalog.
 * Labels are the catalog's own: only V19's live-tested connections say "Tested".
 */
export function AgentConnectorShowcase() {
  const counts = { tested: 0, official: 0, community: 0 };
  for (const e of CONNECTOR_CATALOG) counts[e.status]++;
  return <section aria-labelledby="agent-connectors" className="public-catalog-section agent-connectors">
    <div className="integration-section-heading">
      <p className="integration-eyebrow">Agent connectors</p>
      <h2 id="agent-connectors">{CONNECTOR_CATALOG.length} services.<br /><span>Your rules for each one.</span></h2>
      <p>The V19 Agent can use the tools your team already works in. An admin connects each service once, by signing in or with an API token, and decides what the Agent may do: reads only, ask every time, allowed, or blocked. Every call is recorded. Any other hosted MCP server can be added by its address.</p>
    </div>
    <ul className="agent-connectors-key" aria-label="What the labels mean">
      {(["tested", "official", "community"] as const).map((s) => <li key={s}><span className="agent-connectors-badge" data-status={s}>{CONNECTOR_STATUS_LABELS[s].label}</span> <span>{counts[s]} · {CONNECTOR_STATUS_LABELS[s].detail}</span></li>)}
    </ul>
    <div className="agent-connectors-grid">
      {CONNECTOR_CATEGORIES.map((cat) => {
        const items = CONNECTOR_CATALOG.filter((e) => e.category === cat.id);
        if (!items.length) return null;
        return <div key={cat.id} className="agent-connectors-group">
          <h3>{cat.label} <span>{items.length}</span></h3>
          <ul>{items.map((e) => <li key={e.id} data-status={e.status} title={`${e.name} · ${CONNECTOR_STATUS_LABELS[e.status].label}`}>{e.name.replace(/ \((Agent tools)\)$/, "")}{e.status === "tested" && <span className="sr-only"> (tested)</span>}</li>)}</ul>
        </div>;
      })}
    </div>
    <p className="agent-connectors-note">Names are trademarks of their owners and do not imply endorsement. “Official · preview” servers are run by their vendors; V19 labels a connection “Tested” only after testing it against a real account. <Link href="/docs/mcp-tools">How connectors work →</Link></p>
  </section>;
}

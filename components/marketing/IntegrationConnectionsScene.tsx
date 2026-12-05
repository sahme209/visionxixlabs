import type { PublicCatalogEntry } from "@/lib/integrations/publicIntegrationCatalog";
import { IntegrationCatalogLogo } from "./IntegrationCatalogLogo";

/** Decorative logo marquee; complete names, status and limits remain in the catalog.
 * Two rows drift in opposite directions using CSS only (no JS clock). Each row is
 * rendered twice so the loop is seamless; hover pauses it and reduced motion stops it. */
export function IntegrationConnectionsScene({ entries }: { entries: PublicCatalogEntry[] }) {
  const midpoint = Math.ceil(entries.length / 2);
  return <div className="integration-connections-scene" aria-hidden="true">
    {[entries.slice(0, midpoint), entries.slice(midpoint)].map((row, index) =>
      <div key={index} className="integration-marquee" data-direction={index === 0 ? "left" : "right"}>
        <div className="integration-logo-track" style={{ animationDuration: `${Math.max(40, row.length * 3.2)}s` }}>
          {[0, 1].map(copy => row.map(entry =>
            <div key={`${copy}-${entry.id}`} className="integration-logo-tile" data-copy={copy}><IntegrationCatalogLogo id={entry.id} /><span>{entry.name}</span></div>))}
        </div>
      </div>)}
  </div>;
}

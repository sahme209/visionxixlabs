import Link from "next/link";
import { REPLACED_TOOLS, REPLACES_HEADING, REPLACES_LEAD, STAYS_YOURS } from "@/lib/marketing/replaces";

/**
 * Homepage: what V19 takes the place of. Each row reads left to right, from the
 * tool a team has today to what V19 does instead, and the last block says what
 * stays where it is. Data and the rules for it live in lib/marketing/replaces.ts.
 */
export function ReplacesBand() {
  return (
    <section className="craft-replaces px-5 py-24 sm:px-8 lg:px-10" aria-labelledby="public-replaces-title">
      <div className="mx-auto max-w-[1080px]">
        <div className="public-section-intro"><p>The new way to ship</p><h2 id="public-replaces-title">{REPLACES_HEADING}</h2></div>
        <p className="craft-replaces-lead">{REPLACES_LEAD}</p>
        <ol className="craft-replaces-rows">
          {REPLACED_TOOLS.map((tool) => (
            <li key={tool.id}>
              <div className="craft-replaces-before">
                <p><span className="sr-only">Instead of: </span>{tool.before}</p>
                <p>{tool.examples}</p>
              </div>
              <span className="craft-replaces-arrow" aria-hidden="true" />
              <div className="craft-replaces-now">
                <h3>{tool.now}</h3>
                <p>{tool.detail}</p>
                <Link href={tool.link.href}>{tool.link.label}</Link>
              </div>
            </li>
          ))}
        </ol>
        <div className="craft-replaces-stays">
          <h3>What stays where it is</h3>
          <ul>{STAYS_YOURS.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      </div>
    </section>
  );
}

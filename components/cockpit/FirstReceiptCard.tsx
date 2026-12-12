import { timeToFirstDeployLine } from "@/lib/onboarding/timeToFirstDeploy";
import { EVIDENCE_PACK_CONTENTS, evidencePackHref, releaseRecordHref, type FirstDeploy } from "@/lib/onboarding/firstReceipt";

/**
 * The first real deploy and its receipt (the release evidence pack for that commit). Download only;
 * exporting is read-only and audited by the route.
 */
export function FirstReceiptCard({ deploy, headingLevel = 2 }: { deploy: FirstDeploy; headingLevel?: 2 | 3 }) {
  const zip = evidencePackHref(deploy);
  const json = evidencePackHref(deploy, "json");
  const record = releaseRecordHref(deploy);
  if (!zip || !json || !record) return null;
  const took = timeToFirstDeployLine(deploy.signedUpAt, deploy.at);
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const when = new Date(deploy.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return (
    <section aria-labelledby="first-receipt-heading" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.08em] text-zinc-500">Your first governed deploy</p>
          <Heading id="first-receipt-heading" className="mt-1 text-[15px] font-medium text-zinc-100">
            {deploy.repository}{deploy.environment ? ` to ${deploy.environment}` : ""}
          </Heading>
          <p className="mt-1 font-mono text-xs text-zinc-400">{deploy.commit!.slice(0, 12)} · {deploy.outcome} · {when}</p>
          {took && <p className="mt-1 text-xs text-zinc-300">{took}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={zip} className="cockpit-btn cockpit-btn-primary">Download its receipt</a>
          <a href={record} className="cockpit-btn">See its record</a>
          <a href={json} className="cockpit-btn">JSON</a>
        </div>
      </div>
      <p className="mt-3 text-[13px] leading-5 text-zinc-400">The real version of the sample receipt: the release evidence pack for this commit. It holds:</p>
      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {EVIDENCE_PACK_CONTENTS.map((item) => (
          <li key={item} className="flex gap-2 text-xs leading-5 text-zinc-300"><span aria-hidden="true" className="text-zinc-500">✓</span>{item}</li>
        ))}
      </ul>
    </section>
  );
}

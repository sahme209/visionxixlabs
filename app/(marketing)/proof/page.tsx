import type { Metadata } from "next";
import Link from "next/link";
import { readOwnRecord } from "@/lib/marketing/ownRecord.server";
import { OWN_PUBLIC_REPOSITORY, OWN_RECORD_DAYS, summarizeOwnRecord, type OwnOutcome } from "@/lib/marketing/ownRecord";

export const revalidate = 600;

export const metadata: Metadata = {
  title: "V19 ships V19 — our own release record — V19",
  alternates: { canonical: "/proof" },
  description:
    "Every release of V19's website and desktop app goes through V19 itself. Here is the record of the last 90 days: each deploy, its commit, its outcome and how many people approved it, all checkable on GitHub.",
};

const OUTCOME_LABEL: Record<OwnOutcome, string> = {
  succeeded: "Succeeded",
  failed: "Failed",
  running: "Running",
  unknown: "Not known",
};

const STEPS = [
  "Someone starts the release in the V19 desktop app: environment, commit or tag.",
  "V19 applies that environment's rules: change window, freeze, branch and version rules.",
  "The commit must be on main with every CI run on it passed, or nothing is built.",
  "A person approves the exact candidate. The person who asked can't approve it when another owner or admin exists.",
  "Production promotes the build staging already checked. It is never rebuilt, and a failed health check rolls back.",
  "The outcome is recorded on the deployment, the approval and the audit log.",
];

export default async function ProofPage() {
  const deploys = await readOwnRecord();
  const summary = deploys ? summarizeOwnRecord(deploys) : null;
  return (
    <main className="relative isolate">
      <section className="mx-auto max-w-[1080px] px-5 pb-10 pt-16 sm:px-8 sm:pt-24">
        <p className="text-sm text-zinc-400">Our own record · checkable on GitHub</p>
        <div className="mt-5 grid gap-6 lg:grid-cols-[0.8fr_1.2fr] lg:items-end lg:gap-12">
        <h1 className="text-[clamp(2.25rem,5vw,4rem)] font-medium leading-[1.05] tracking-tighter text-zinc-100">
          V19 ships V19.
        </h1>
        <p className="text-base leading-7 text-zinc-400">
          We don&apos;t have customer case studies to show you yet. What we can show in full is our own record: every
          release of this website and the V19 desktop app goes through V19, under the same rules you would use.
          Each line below links to the public commit and the public build run, so you can check it yourself.
        </p>
        </div>
      </section>

      <section aria-labelledby="proof-record" className="mx-auto max-w-[1080px] px-5 pb-12 sm:px-8">
        <h2 id="proof-record" className="text-lg font-medium text-zinc-100">The last {OWN_RECORD_DAYS} days</h2>
        {deploys === null ? (
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
            The live record isn&apos;t available right now. The process below is how every release runs.
          </p>
        ) : deploys.length === 0 ? (
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">No releases went out in the last {OWN_RECORD_DAYS} days.</p>
        ) : (
          <>
            <dl className="mt-5 grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Deploys", summary!.total],
                ["Succeeded", summary!.succeeded],
                ["Failed", summary!.failed],
                ["Approved by a person", summary!.approvedByPeople],
              ].map(([label, value]) => (
                <div key={label as string} className="rounded-lg border border-white/10 bg-white/[0.03] p-4">
                  <dt className="text-xs text-zinc-500">{label}</dt>
                  <dd className="mt-1 text-2xl font-medium text-zinc-100">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-6 overflow-x-auto rounded-lg border border-white/10">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr className="border-b border-white/10">
                    <th scope="col" className="px-4 py-3 font-medium">When (UTC)</th>
                    <th scope="col" className="px-4 py-3 font-medium">Environment</th>
                    <th scope="col" className="px-4 py-3 font-medium">Commit</th>
                    <th scope="col" className="px-4 py-3 font-medium">Outcome</th>
                    <th scope="col" className="px-4 py-3 font-medium">Approved by</th>
                    <th scope="col" className="px-4 py-3 font-medium">Build run</th>
                  </tr>
                </thead>
                <tbody className="text-zinc-300">
                  {deploys.map((d) => (
                    <tr key={`${d.at}-${d.environment}`} className="border-b border-white/5 last:border-0">
                      <td className="px-4 py-3 tabular-nums">{d.at.slice(0, 16).replace("T", " ")}</td>
                      <td className="px-4 py-3">{d.environment}</td>
                      <td className="px-4 py-3 font-mono text-xs">
                        {d.commitUrl ? <a href={d.commitUrl} className="underline underline-offset-4 hover:text-zinc-100">{d.commit}</a> : "Not recorded"}
                      </td>
                      <td className="px-4 py-3">{OUTCOME_LABEL[d.outcome]}</td>
                      <td className="px-4 py-3">{d.approvers === null ? "No approval rule" : d.approvers === 1 ? "1 person" : `${d.approvers} people`}</td>
                      <td className="px-4 py-3">
                        {d.runUrl ? <a href={d.runUrl} className="underline underline-offset-4 hover:text-zinc-100">Open</a> : "Not recorded"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs leading-5 text-zinc-500">
              Only deploys of the public repository {OWN_PUBLIC_REPOSITORY} are listed. Failed deploys stay in the list. Names of the people who approved are left out.
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="proof-steps" className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <h2 id="proof-steps" className="text-lg font-medium text-zinc-100">What every release goes through</h2>
        <ol className="craft-note-grid craft-step-grid mt-5 grid gap-3 text-sm leading-6 text-zinc-400 sm:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((s) => <li key={s}>{s}</li>)}
        </ol>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/check" className="rounded-md bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-white">Check your own cloud, free</Link>
          <Link href="/why" className="rounded-md border border-white/15 px-4 py-2 text-sm text-zinc-200 hover:bg-white/5">Why V19</Link>
        </div>
      </section>
    </main>
  );
}

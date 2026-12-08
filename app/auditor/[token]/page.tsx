/**
 * /auditor/[token] — Auditor Room (paid add-on). A read-only room for a customer's auditor: one
 * regulator framework and period, open 90 days after payment. No V19 account needed; the signed
 * link is the key, and the room's state is checked on every view. Every view is written to the
 * customer's audit log.
 */
import type { Metadata } from "next";
import { AUDITOR_ROOM } from "@/lib/billing/paidAddOns";
import { readRegulatorPackWithReport } from "@/lib/compliance/regulatorPackRead";
import { drawSample, parseSampleSize, parseSeed, samplePopulation } from "@/lib/compliance/auditorRoom";
import { openAuditorRoomByToken, recordAuditorRoomView } from "@/lib/compliance/auditorRoomStore";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Auditor Room · V19", robots: { index: false, follow: false } };

const CLOSED_TEXT: Record<string, string> = {
  invalid: "This link is not valid. Ask the company that sent it for a new one.",
  closed: "The company closed this room. Ask them if you need it again.",
  expired: `This room was open for ${AUDITOR_ROOM.openDays} days and has now ended.`,
  refunded: "This room is closed.",
  payment_failed: "This room is not open.",
  awaiting_payment: "This room is not open yet.",
};

const day = (iso: string) => iso.slice(0, 10);

export default async function AuditorRoomPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const q = await searchParams;
  const opened = await openAuditorRoomByToken(token);
  if (!opened.ok) {
    return (
      <main className="mx-auto max-w-xl px-6 py-24 text-center">
        <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">V19 Auditor Room</p>
        <h1 className="mt-3 text-xl font-medium text-zinc-100">This room is not available</h1>
        <p className="mt-3 text-sm text-zinc-400">{CLOSED_TEXT[opened.state] ?? CLOSED_TEXT.invalid}</p>
      </main>
    );
  }
  const { room, expiresAt } = opened;
  let data;
  try { data = await readRegulatorPackWithReport(room.organizationId, room.framework, room.periodFrom, room.periodTo); } catch { data = null; }
  if (!data) {
    return (
      <main className="mx-auto max-w-xl px-6 py-24 text-center">
        <h1 className="text-xl font-medium text-zinc-100">The evidence could not be read just now</h1>
        <p className="mt-3 text-sm text-zinc-400">Please try again in a few minutes. Nothing was recorded for this visit.</p>
      </main>
    );
  }
  const { pack, report } = data;
  const population = samplePopulation(report, pack);
  const size = parseSampleSize(q.size);
  const seed = parseSeed(q.seed, room.id);
  const sample = q.size || q.seed ? drawSample(population, size, seed) : [];
  await recordAuditorRoomView(room, { packDigest: pack.digest, sampleSize: sample.length, seed: sample.length ? seed : "", download: false });
  const csvHref = `/auditor/${encodeURIComponent(token)}/sample.csv?size=${size}&seed=${encodeURIComponent(seed)}`;

  return (
    <main className="mx-auto max-w-5xl px-6 py-14 text-zinc-200">
      <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">V19 Auditor Room · read-only</p>
      <h1 className="mt-2 text-2xl font-medium text-zinc-50">{pack.frameworkName}</h1>
      <p className="mt-2 text-sm text-zinc-400">Prepared for {room.auditorLabel}. Period {day(pack.from)} to {day(pack.to)}. Open until {day(expiresAt.toISOString())}. Every visit and download is written to the company&apos;s audit log.</p>

      <section aria-labelledby="room-population" className="mt-10">
        <h2 id="room-population" className="text-base font-medium text-zinc-100">Population</h2>
        <dl className="mt-3 grid max-w-3xl grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 p-3"><dt className="text-xs text-zinc-500">Production deployments</dt><dd className="mt-1 text-lg text-zinc-100">{pack.population.productionDeployments}</dd></div>
          <div className="rounded-xl border border-white/10 p-3"><dt className="text-xs text-zinc-500">Production governed changes</dt><dd className="mt-1 text-lg text-zinc-100">{pack.population.productionGovernedChanges}</dd></div>
          <div className="rounded-xl border border-white/10 p-3"><dt className="text-xs text-zinc-500">Changes made outside V19</dt><dd className="mt-1 text-lg text-zinc-100">{pack.population.unexplainedChanges}</dd></div>
          <div className="rounded-xl border border-white/10 p-3"><dt className="text-xs text-zinc-500">Changes you can sample</dt><dd className="mt-1 text-lg text-zinc-100">{population.length}</dd></div>
        </dl>
        {pack.truncated ? <p className="mt-2 text-xs text-zinc-400">This period holds more records than one room shows; ask the company for a shorter period.</p> : null}
      </section>

      <section aria-labelledby="room-controls" className="mt-10">
        <h2 id="room-controls" className="text-base font-medium text-zinc-100">Controls</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-zinc-500"><tr><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Requirement</th><th className="px-3 py-2">Covered</th><th className="px-3 py-2">Exceptions</th></tr></thead>
            <tbody>
              {pack.controls.map((c) => (
                <tr key={c.key} className="border-t border-white/5 align-top">
                  <td className="px-3 py-2 text-zinc-400">{c.reference}</td>
                  <td className="px-3 py-2">{c.requirement}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{c.population ? `${c.covered} of ${c.population}` : "No population"}</td>
                  <td className="px-3 py-2 text-xs text-zinc-400">{c.exceptions.length ? c.exceptions.slice(0, 12).join(", ") + (c.exceptions.length > 12 ? ` and ${c.exceptions.length - 12} more` : "") : "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {pack.productionGuard?.checks ? (
        <section aria-labelledby="room-guard" className="mt-10">
          <h2 id="room-guard" className="text-base font-medium text-zinc-100">Production guard</h2>
          <p className="mt-2 max-w-3xl text-sm text-zinc-400">{pack.productionGuard.statement}</p>
          <p className="mt-3 text-sm text-zinc-300">
            {pack.productionGuard.checks} decisions on {pack.productionGuard.guardedEnvironments.join(", ")}: {pack.productionGuard.passed} passed, {pack.productionGuard.fixForward} let out as a stated fix, {pack.productionGuard.held} held.
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            {pack.productionGuard.unchecked.length
              ? `Production deployments with no guard check recorded (the guard was off then, or the record is missing): ${pack.productionGuard.unchecked.slice(0, 12).join(", ")}${pack.productionGuard.unchecked.length > 12 ? ` and ${pack.productionGuard.unchecked.length - 12} more` : ""}.`
              : "Every production deployment to a guarded environment has a guard check recorded. Rollbacks and emergency bypasses are not guarded."}
          </p>
        </section>
      ) : null}

      <section aria-labelledby="room-sample" className="mt-10">
        <h2 id="room-sample" className="text-base font-medium text-zinc-100">Draw a sample</h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">V19 picks the rows at random from the seed you type, so the same size and seed always give the same rows. Keep the seed in your workpapers to re-draw the sample later.</p>
        <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Sample size
            <input type="number" name="size" min={1} max={AUDITOR_ROOM.maxSampleSize} defaultValue={size} className="mt-1 block w-28 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <label className="text-xs text-zinc-400">Seed
            <input type="text" name="seed" pattern="[A-Za-z0-9-]{1,40}" defaultValue={q.seed ?? ""} placeholder={`room-${room.id}`} className="mt-1 block w-56 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" />
          </label>
          <button type="submit" className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm font-medium text-black hover:bg-white">Draw sample</button>
          {sample.length ? <a href={csvHref} className="inline-flex min-h-9 items-center rounded-full border border-white/15 px-4 text-sm text-zinc-100 hover:border-white/30">Download sample (CSV)</a> : null}
        </form>
        {sample.length ? (
          <ol className="mt-6 space-y-3">
            {sample.map((s, i) => (
              <li key={s.ref} className="rounded-xl border border-white/10 p-4">
                <p className="text-xs text-zinc-500">#{i + 1} · {s.kind.replace("_", " ")} · {day(s.date)} · {s.environment} · {s.ref}</p>
                <p className="mt-1 text-sm text-zinc-100">{s.what}</p>
                <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                  <div><dt className="inline text-zinc-500">Requested by </dt><dd className="inline">{s.requestedBy || "Not recorded"}</dd></div>
                  <div><dt className="inline text-zinc-500">Approved by </dt><dd className="inline">{s.approvedBy || "Not recorded"}</dd></div>
                  <div><dt className="inline text-zinc-500">Review </dt><dd className="inline">{s.review || "Not recorded"}</dd></div>
                  <div><dt className="inline text-zinc-500">Checks </dt><dd className="inline">{s.checks || "Not applicable"}</dd></div>
                  <div><dt className="inline text-zinc-500">Change ticket </dt><dd className="inline">{s.changeTicket || "None"}</dd></div>
                  <div><dt className="inline text-zinc-500">Outcome </dt><dd className="inline">{s.outcome || "Not recorded"}</dd></div>
                  <div><dt className="inline text-zinc-500">Way back </dt><dd className="inline">{s.rollback || "Not recorded"}</dd></div>
                  <div><dt className="inline text-zinc-500">Exceptions </dt><dd className="inline">{s.exceptions.length ? s.exceptions.join(", ") : "None"}</dd></div>
                </dl>
              </li>
            ))}
          </ol>
        ) : population.length === 0 ? <p className="mt-4 text-sm text-zinc-400">There are no production changes in this period to sample.</p> : null}
      </section>

      <footer className="mt-12 border-t border-white/10 pt-4 text-xs text-zinc-500">
        <p>{pack.disclaimer}</p>
        <p className="mt-1">Regulator pack SHA-256: <code className="break-all">{pack.digest}</code></p>
      </footer>
    </main>
  );
}

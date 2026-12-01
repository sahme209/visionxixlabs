import Link from "next/link";
import { BACK_OFFICE_TOOLS } from "@/lib/founder/backOfficeTools";

/** Founder directory of the older admin tools. The layout has already checked that the viewer is the founder. */
export default function FounderToolsPage() {
  return (
    <div className="space-y-5 pb-10">
      <div><h1 className="text-2xl font-semibold tracking-tight">More tools</h1><p className="mt-1 text-sm text-zinc-400">Detailed admin pages for single jobs. They open in the admin area, which uses the same founder-only sign-in.</p></div>
      <div className="grid gap-5 lg:grid-cols-2">
        {BACK_OFFICE_TOOLS.map((g) => (
          <section key={g.title} aria-label={g.title} className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
            <h2 className="text-base font-medium text-zinc-50">{g.title}</h2>
            <ul className="mt-3 space-y-2">{g.tools.map((t) => (
              <li key={t.href}><Link href={t.href} className="group block rounded-lg border border-white/8 bg-black/20 px-3 py-2 hover:border-white/20"><span className="text-sm text-zinc-100 group-hover:underline group-hover:underline-offset-4">{t.title}</span><span className="block text-xs text-zinc-400">{t.what}</span></Link></li>
            ))}</ul>
          </section>
        ))}
      </div>
    </div>
  );
}

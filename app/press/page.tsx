import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { Navigation } from "@/components/Navigation";
import { SITE_URL } from "@/lib/seo";
import { PageHero } from "@/components/marketing/PageHero";

export const metadata: Metadata = {
  title: "Press and brand — Vision XIX Labs",
  description: "Approved V19 description, links, and brand assets.",
  alternates: { canonical: `${SITE_URL}/press` },
};

export default function PressPage() {
  return (
    <div className="axiom-canvas min-h-screen bg-[#0a0908] text-zinc-100">
      <Navigation />
      <main className="public-reading-marketing-page">
        <PageHero
          eyebrow="Press and brand"
          title="Describe V19"
          muted="accurately."
          lead={<>Use the language and assets below. Product availability should always
            follow the current download and integration pages.</>}
        />

        <div className="craft-press-grid mt-16 grid gap-4 md:grid-cols-2">
          <section className="rounded-2xl border border-white/8 p-7">
            <h2 className="text-lg font-medium">Approved description</h2>
            <p className="mt-3 text-sm leading-7 text-zinc-400">
              V19 is one system for every production change: deploys, approvals,
              change tickets and the audit record in one place, with a desktop
              app for the team and a web cockpit for admins. Production changes
              wait for a person&apos;s approval, and each one is recorded.
            </p>
          </section>
          <section className="rounded-2xl border border-white/8 p-7">
            <h2 className="text-lg font-medium">Product boundary</h2>
            <p className="mt-3 text-sm leading-7 text-zinc-400">
              Do not describe V19 as autonomous, certified or audited. Code stays
              on GitHub or GitLab and deploy jobs run on the customer&apos;s own CI;
              V19 decides whether a change may ship and records what happened.
              Integrations are described by their actual connection status.
            </p>
          </section>
          <section className="rounded-2xl border border-white/8 p-7">
            <h2 className="text-lg font-medium">Logo</h2>
            <div className="mt-4 flex items-center gap-5">
              <span className="craft-press-mark">
                <Image src="/brand/v19-mark.svg" alt="V19 mark" width={70} height={56} />
              </span>
              <div>
                <p className="text-sm leading-6 text-zinc-400">
                  Keep clear space around the mark. Do not recolor, distort, or
                  imply certification or partnership.
                </p>
                <p className="mt-2 text-sm">
                  <a href="/brand/v19-mark.svg" download="v19-mark.svg" className="text-zinc-300 underline decoration-white/20 underline-offset-4 hover:text-white">Download the mark (SVG)</a>
                </p>
              </div>
            </div>
          </section>
          <section className="rounded-2xl border border-white/8 p-7">
            <h2 className="text-lg font-medium">Canonical links</h2>
            <div className="mt-3 space-y-2 text-sm">
              <p><Link href="/" className="text-zinc-300 underline decoration-white/20 underline-offset-4 hover:text-white">{SITE_URL}</Link></p>
              <p><Link href="/product" className="text-zinc-300 underline decoration-white/20 underline-offset-4 hover:text-white">{SITE_URL}/product</Link></p>
              <p><Link href="/download" className="text-zinc-300 underline decoration-white/20 underline-offset-4 hover:text-white">{SITE_URL}/download</Link></p>
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}

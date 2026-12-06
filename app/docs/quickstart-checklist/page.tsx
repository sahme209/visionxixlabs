import type { Metadata } from "next";
import Link from "next/link";
import {
    ArrowRightIcon,
    CheckCircleIcon,
    CloudIcon,
    CommandLineIcon,
    CpuChipIcon,
    ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { Callout, DocFeedback, DocFigure, DocFooterNav, DocHeader } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
    title: "Quickstart checklist — V19 Documentation",
    description: "A verified checklist for installing V19 and completing a first non-production deployment workflow.",
};

interface ChecklistItem {
    num: string;
    title: string;
    body: string;
    status: string;
    link?: { href: string; label: string };
}

const STEPS: readonly ChecklistItem[] = [
    {
        num: "01",
        title: "Download the correct installer",
        body: "Use the live release manifest to choose the build matching your operating system and architecture. Review the displayed signing or notarization status before installing.",
        status: "release-backed",
        link: { href: "/download", label: "Download V19" },
    },
    {
        num: "02",
        title: "Install and launch V19",
        body: "Follow the platform instructions. On Windows, the Microsoft Store edition is signed by Microsoft and updates itself; the direct installer can show a SmartScreen warning.",
        status: "platform-specific",
        link: { href: "/docs/desktop-install", label: "Installation guide" },
    },
    {
        num: "03",
        title: "Complete desktop authentication",
        body: "Start sign-in from the installed app. Approve the short-lived pairing request in your browser, then return to V19 Agent. The browser flow authenticates the desktop; it is not a hosted product.",
        status: "identity required",
    },
    {
        num: "04",
        title: "Confirm the empty workspace",
        body: "Before adding data, verify that catalogs, requests, approvals, evidence, and integrations show explicit empty or disconnected states instead of fictional records.",
        status: "no sample fallback",
    },
    {
        num: "05",
        title: "Configure one safe integration",
        body: "Install the GitHub App on a dedicated test repository first. For AWS ECS, configure a non-production environment target and a narrowly trusted GitHub Actions OIDC role.",
        status: "connector-dependent",
        link: { href: "/docs/aws-setup", label: "AWS setup guide" },
    },
    {
        num: "06",
        title: "Create and review a deployment request",
        body: "Capture intake, resolve readiness checks, choose the versioned playbook, and collect the required approvals. Missing permissions or rejected approvals must block progression.",
        status: "approval-gated",
        link: { href: "/docs/approval-workflow", label: "Approval workflow" },
    },
    {
        num: "07",
        title: "Validate, collect evidence, and close",
        body: "Use only the configured tenant workflow, record the observed ECS validation result, preserve the action evidence, and confirm the rollback path before enabling production.",
        status: "human-confirmed",
        link: { href: "/docs/rollback", label: "AWS ECS rollback" },
    },
];

export default function QuickstartChecklistPage() {
    return (
        <>
            <DocHeader
                number="02"
                kicker="Quickstart"
                title="Install, configure, and verify your first workflow."
                summary="Seven concrete steps for the downloadable application. Timing depends on your operating system, identity provider, connector permissions, and deployment scope."
            />
            <DocFigure src="/docs/website-download.webp" alt="The V19 download page listing installers by operating system" caption="Step 1 starts on the download page. Check the signing status shown for your installer before you open it." height={1000} />
            <DocFigure src="/docs/desktop/home.webp" alt="The V19 desktop Home screen after sign-in" caption="After you sign in, Home shows your first governed deploy, a box to plan the next change and the things waiting on someone. Shown with Northwind Bank sample data." />

            <Callout variant="safe" title="Use a non-production environment first">
                This checklist does not authorize production changes. Use dedicated test accounts and least-privilege credentials. The website sandbox is isolated sample data; the installed app must display actual connection and operation results.
            </Callout>

            <ol className="relative space-y-3 mb-12 before:pointer-events-none before:absolute before:bottom-3 before:left-[26px] before:top-3 before:w-px before:bg-linear-to-b before:from-brand-coral/40 before:via-brand-orange/30 before:to-transparent">
                {STEPS.map((step) => (
                    <li key={step.num} className="relative rounded-2xl border border-white/6 bg-white/1.5 p-5 pl-16 hover:border-brand-coral/25 hover:bg-brand-coral/2 transition-all">
                        <span aria-hidden="true" className="absolute left-4 top-5 w-9 h-9 rounded-full bg-linear-to-br from-brand-coral/15 to-brand-orange/15 border border-brand-coral/30 flex items-center justify-center text-[11px] font-mono font-semibold text-brand-coral tabular-nums">
                            {step.num}
                        </span>
                        <div className="mb-2 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                            <h2 className="min-w-0 flex-[1_1_11rem] text-[15px] font-semibold leading-tight text-white">{step.title}</h2>
                            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 sm:mt-1">{step.status}</span>
                        </div>
                        <p className="text-[13.5px] text-zinc-400 leading-relaxed mb-3">{step.body}</p>
                        {step.link && (
                            <Link
                                href={step.link.href}
                                className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-coral/90 hover:text-brand-coral transition-colors"
                            >
                                {step.link.label}
                                <ArrowRightIcon aria-hidden="true" className="h-3 w-3" />
                            </Link>
                        )}
                    </li>
                ))}
            </ol>

            <section className="rounded-2xl border border-emerald-500/20 bg-emerald-500/3 p-6 mb-12">
                <header className="flex items-center gap-2 mb-3">
                    <CheckCircleIcon aria-hidden="true" className="h-4 w-4 text-emerald-400" />
                    <h2 className="text-[10px] font-mono uppercase tracking-[0.22em] text-emerald-400">
                        Completion evidence
                    </h2>
                </header>
                <ul className="space-y-2 text-[13.5px] text-zinc-300 leading-relaxed">
                    <li className="flex items-start gap-2"><span className="text-emerald-400 mt-0.5">✓</span> Installed version and architecture recorded.</li>
                    <li className="flex items-start gap-2"><span className="text-emerald-400 mt-0.5">✓</span> Desktop pairing approved and session state visible.</li>
                    <li className="flex items-start gap-2"><span className="text-emerald-400 mt-0.5">✓</span> Connector result reflects the real configured service.</li>
                    <li className="flex items-start gap-2"><span className="text-emerald-400 mt-0.5">✓</span> Request, approval, validation, evidence, and closure states persisted.</li>
                    <li className="flex items-start gap-2"><span className="text-emerald-400 mt-0.5">✓</span> Any blocked or unavailable capability remains explicitly labeled.</li>
                </ul>
            </section>

            <section>
                <h2 className="text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-400 mb-4">Read next</h2>
                <div className="grid sm:grid-cols-2 gap-3">
                    {[
                        { href: "/docs/security-model", icon: ShieldCheckIcon, title: "Security model", desc: "Access, storage, tenant boundaries, and revocation." },
                        { href: "/docs/governance-approvals", icon: CpuChipIcon, title: "Approvals and governance", desc: "Readiness, approval, validation, and operational safeguards." },
                        { href: "/docs/aws-setup", icon: CloudIcon, title: "AWS ECS setup", desc: "Configure the tenant workflow, OIDC role, and deployment target." },
                        { href: "/docs/desktop-install", icon: CommandLineIcon, title: "Desktop installation", desc: "Platform requirements, signing status, first launch, and updates." },
                    ].map((card) => {
                        const Icon = card.icon;
                        return (
                            <Link key={card.href} href={card.href} className="group rounded-xl border border-white/6 bg-white/1.5 p-4 hover:border-brand-coral/25 hover:bg-brand-coral/3 transition-all">
                                <div className="flex items-center gap-2 mb-2">
                                    <Icon aria-hidden="true" className="h-4 w-4 text-brand-coral/70 group-hover:text-brand-coral transition-colors" />
                                    <p className="text-[14px] font-semibold text-white">{card.title}</p>
                                </div>
                                <p className="text-[12.5px] text-zinc-400 leading-snug">{card.desc}</p>
                            </Link>
                        );
                    })}
                </div>
            </section>

            <DocFooterNav />
            <DocFeedback />
        </>
    );
}

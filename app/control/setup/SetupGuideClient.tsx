"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { IntegrationConnectionAction } from "@/components/auth/IntegrationConnectionAction";
import { environmentCreateError, missingStarterEnvironments, type SetupGuide, type SetupGuideStep } from "@/lib/onboarding/setupGuide";
import { letApproveErrorMessage } from "@/lib/onboarding/productionApprovers";

const primary = "cockpit-btn cockpit-btn-primary";
const secondary = "cockpit-btn";
const textLink = "text-xs text-zinc-300 underline underline-offset-4 hover:text-zinc-100";

export function SetupGuideClient({ guide, environments, canManage, isOwner = false, candidates = [], firstReceipt = null }: { guide: SetupGuide; environments: string[]; canManage: boolean; isOwner?: boolean; candidates?: { userId: string; name: string }[]; firstReceipt?: ReactNode }) {
  const pct = Math.round((guide.done / guide.total) * 100);
  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Setup steps" className="lg:sticky lg:top-24 lg:self-start">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="relative h-10 w-10 shrink-0 rounded-full" style={{ background: `conic-gradient(rgb(228 228 231) ${pct}%, rgb(255 255 255 / 0.08) 0)` }}>
            <span className="absolute inset-[3px] flex items-center justify-center rounded-full bg-zinc-950 text-[12px] tabular-nums text-zinc-300">{guide.done}/{guide.total}</span>
          </span>
          <p className="text-xs text-zinc-400">{guide.complete ? "Setup complete" : `${guide.done} of ${guide.total} done`}</p>
        </div>
        <ol className="mt-4 space-y-1">
          {guide.steps.map((s, i) => (
            <li key={s.id}>
              <a href={`#${s.id}`} aria-current={s.current ? "step" : undefined} className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] ${s.current ? "bg-white/[0.06] text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}>
                <StepMark step={s} index={i} small />
                <span className={s.done ? "line-through decoration-zinc-600" : ""}>{s.title}</span>
              </a>
            </li>
          ))}
        </ol>
        <Link href="/control/first-deploy" className={`mt-4 block ${textLink}`}>Try the sample scenarios first</Link>
      </nav>

      <div className="min-w-0 space-y-4">
        {guide.complete && (
          <section aria-labelledby="setup-done" className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
            <h2 id="setup-done" className="text-base font-medium text-zinc-100">Your workspace is set up</h2>
            <p className="mt-1 text-[13px] leading-5 text-zinc-400">Production now waits for a second person and every deploy keeps a receipt. Good next steps:</p>
            <ul className="mt-3 flex flex-wrap gap-2">
              <li><Link href="/docs/agent-gateway#connect" className={secondary}>Guard your AI coding agents</Link></li>
              <li><Link href="/control/governance" className={secondary}>Review approval rules</Link></li>
              <li><Link href="/control/runs" className={secondary}>See your runs</Link></li>
            </ul>
          </section>
        )}
        {guide.steps.map((s, i) => (
          <StepCard key={s.id} step={s} index={i}>
            {s.id === "connect" && <ConnectStep done={s.done} canManage={canManage} />}
            {s.id === "environments" && <EnvironmentsStep existing={environments} canManage={canManage} />}
            {s.id === "deploy" && <DeployStep done={s.done} />}
            {s.id === "deploy" && s.done && firstReceipt && <div className="mt-4">{firstReceipt}</div>}
            {s.id === "team" && <TeamStep canManage={canManage} isOwner={isOwner} candidates={candidates} />}
          </StepCard>
        ))}
      </div>
    </div>
  );
}

function StepMark({ step, index, small = false }: { step: SetupGuideStep; index: number; small?: boolean }) {
  const size = small ? "h-5 w-5 text-[12px]" : "h-7 w-7 text-xs";
  return (
    <span aria-hidden="true" className={`flex ${size} shrink-0 items-center justify-center rounded-full tabular-nums ${step.done ? "bg-zinc-200 text-zinc-900" : step.current ? "border border-zinc-300 text-zinc-100" : "border border-white/20 text-zinc-500"}`}>
      {step.done ? "✓" : index + 1}
    </span>
  );
}

function StepCard({ step, index, children }: { step: SetupGuideStep; index: number; children: ReactNode }) {
  const label = step.done ? "Done" : step.current ? "Next" : "To do";
  return (
    <section id={step.id} aria-labelledby={`${step.id}-heading`} className={`cockpit-card scroll-mt-24 ${step.current ? "ring-1 ring-white/15" : ""}`}>
      <div className="flex items-start gap-3">
        <StepMark step={step} index={index} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={`${step.id}-heading`} className="text-[15px] font-medium text-zinc-100">{step.title}</h2>
            <span className={`rounded-full px-2 py-0.5 text-[12px] ${step.done ? "bg-white/10 text-zinc-300" : step.current ? "bg-zinc-100 text-zinc-900" : "text-zinc-500"}`}>{label}</span>
          </div>
          {step.summary && <p className="mt-1 text-[13px] leading-5 text-zinc-300">{step.summary}</p>}
          {!step.done && <p className="mt-1 text-[13px] leading-5 text-zinc-400">{step.detail}</p>}
          <div className="mt-3">{children}</div>
        </div>
      </div>
    </section>
  );
}

function OwnerOnly() {
  return <p className="text-xs text-zinc-500">Only an owner or admin can do this step. Ask one of them, or see who they are in <Link href="/control/members" className={textLink}>Members</Link>.</p>;
}

function ConnectStep({ done, canManage }: { done: boolean; canManage: boolean }) {
  if (done) return <Link href="/control/integrations" className={textLink}>Manage connections</Link>;
  if (!canManage) return <OwnerOnly />;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <IntegrationConnectionAction provider="github" label="GitHub" connected={false} />
      <span className="text-xs text-zinc-500">or</span>
      <Link href="/control/integrations" className={textLink}>Use GitLab or V19 Code</Link>
    </div>
  );
}

function EnvironmentsStep({ existing, canManage }: { existing: string[]; canManage: boolean }) {
  const router = useRouter();
  const missing = missingStarterEnvironments(existing);
  const [state, setState] = useState<{ working: boolean; error: string | null }>({ working: false, error: null });
  if (!canManage) return existing.length ? null : <OwnerOnly />;

  async function create() {
    setState({ working: true, error: null });
    for (const env of missing) {
      const res = await fetch("/api/dashboard/environment-create", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(env) }).catch(() => null);
      const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; data?: { id?: string } } | null : null;
      if (!res?.ok || !body?.ok || !body.data?.id) {
        setState({ working: false, error: environmentCreateError(body?.error) });
        router.refresh();
        return;
      }
      if (env.tier === "prod") {
        // New environments have no approval rule; production gets one approver other than the requester.
        const rule = await fetch("/api/control/environments/approvals", { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ environmentId: body.data.id, level: 1 }) }).catch(() => null);
        if (!rule?.ok) {
          setState({ working: false, error: "Production was created, but its approval rule could not be set. Set it in Governance before deploying." });
          router.refresh();
          return;
        }
      }
    }
    // The recommended Production deploy rule (default branch, merged PR, passing tests, promoted from
    // Staging) for each registered repository; adds nothing until a repository is registered.
    const deployRule = await fetch("/api/control/branch-policies/recommended", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    if (!deployRule?.ok) {
      setState({ working: false, error: "Staging and Production were created, but Production's deploy rule could not be added. The desktop app offers it again when you deploy to Production." });
      router.refresh();
      return;
    }
    setState({ working: false, error: null });
    router.refresh();
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        {missing.length > 0 && (
          <button type="button" onClick={create} disabled={state.working} className={primary}>
            {state.working ? "Creating…" : `Create ${missing.map((e) => e.name).join(" and ")}`}
          </button>
        )}
        <Link href="/control/import" className={missing.length ? textLink : secondary}>Import from Harness or Octopus</Link>
        {existing.length > 0 && <Link href="/control/governance" className={textLink}>Set approval rules</Link>}
      </div>
      {missing.length > 0 && <p className="mt-2 text-xs text-zinc-500">Production is created with an approval rule: each deploy waits for one owner or admin other than the person deploying. Its deploy rule takes only your main branch from a merged pull request with passing tests, after the same commit succeeded in Staging. You can change both later.</p>}
      {state.error && <p role="alert" className="mt-2 text-xs text-zinc-200">{state.error}</p>}
    </div>
  );
}

function DeployStep({ done }: { done: boolean }) {
  return (
    <div>
      {!done && (
        <ol className="grid gap-2 sm:grid-cols-3">
          {[
            ["Install the desktop app", "Mac, Windows or Linux."],
            ["Pick a repository", "And the environment to deploy to."],
            ["Deploy to staging", "Then request production."],
          ].map(([t, d], i) => (
            <li key={t} className="rounded-xl bg-white/[0.03] p-3">
              <p className="text-[13px] text-zinc-100"><span className="mr-1.5 tabular-nums text-zinc-500">{i + 1}.</span>{t}</p>
              <p className="mt-0.5 text-xs text-zinc-400">{d}</p>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {!done && <Link href="/download" className={primary}>Download the desktop app</Link>}
        <Link href="/docs/getting-started#workflow" className={textLink}>Read the walkthrough</Link>
        {done && <Link href="/control/runs" className={textLink}>See all runs</Link>}
      </div>
    </div>
  );
}

function TeamStep({ canManage, isOwner, candidates }: { canManage: boolean; isOwner: boolean; candidates: { userId: string; name: string }[] }) {
  const router = useRouter();
  const [state, setState] = useState<{ working: string | null; error: string | null }>({ working: null, error: null });
  async function letApprove(userId: string) {
    setState({ working: userId, error: null });
    const res = await fetch("/api/control/approvers/production", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setState({ working: null, error: res?.ok && body?.ok ? null : letApproveErrorMessage(body?.error) });
    router.refresh();
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        {isOwner && candidates.map((c, i) => (
          <button key={c.userId} type="button" onClick={() => letApprove(c.userId)} disabled={state.working !== null} className={i === 0 ? primary : secondary}>
            {state.working === c.userId ? "Saving…" : `Let ${c.name} approve Production`}
          </button>
        ))}
        {canManage ? <Link href="/control/members?template=approver#invite-heading" className={isOwner && candidates.length ? textLink : primary}>Invite an approver</Link> : <OwnerOnly />}
      </div>
      {!isOwner && canManage && candidates.length > 0 && <p className="mt-2 text-xs text-zinc-500">An owner chooses who approves Production.</p>}
      {state.error && <p role="alert" className="mt-2 text-xs text-zinc-200">{state.error}</p>}
    </div>
  );
}

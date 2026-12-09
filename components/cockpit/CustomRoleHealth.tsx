"use client";
/**
 * Custom role health on Members → People (owners and admins): someone refused because their custom
 * role is gone, an owner or admin still narrowed by a custom role from before a promotion, and a custom
 * role that removes "See the workspace". Rules in lib/iam/customRoleHealth.ts; facts read by
 * customRoleHealthFacts.ts. "Clear it" goes through the audited POST /api/control/roles/assign.
 */
import "@/lib/iam/customRoleHealth.css";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CustomRoleScene } from "@/lib/iam/customRoleHealth";

export function CustomRoleHealth({ scene }: { scene: CustomRoleScene }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Quiet when every custom role exists and applies as set.
  if (scene.tone === "ok") return null;

  async function clear(userId: string) {
    setBusy(userId); setFailed(null);
    try {
      const r = await fetch("/api/control/roles/assign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId, customRoleId: null }) });
      const b = await r.json().catch(() => null) as { ok?: boolean } | null;
      if (!r.ok || !b?.ok) { setFailed(userId); return; }
      router.refresh();
    } catch { setFailed(userId); } finally { setBusy(null); }
  }

  return (
    <section className="crh" data-tone={scene.tone} aria-labelledby="custom-role-health-heading" id="custom-role-health">
      <span className="crh-eyebrow">Custom role health</span>
      <h2 id="custom-role-health-heading" className="crh-headline">{scene.headline}</h2>
      <p className="crh-sub">{scene.sub}</p>
      <ul className="crh-list">
        {scene.needs.map((n, i) => (
          <li key={`${n.kind}-${i}`} className="crh-item" data-tone={n.tone}>
            <div className="crh-text">
              <p className="crh-title">{n.title}</p>
              <p className="crh-detail">{n.detail}</p>
              {n.clearUserId && failed === n.clearUserId && <p className="crh-error" role="alert">V19 couldn&apos;t clear it. Nothing changed; try again.</p>}
            </div>
            {n.clearUserId
              ? <button type="button" className="crh-act" data-primary={i === 0 ? "true" : undefined} disabled={busy !== null} onClick={() => void clear(n.clearUserId!)}>{busy === n.clearUserId ? "Clearing…" : n.action}</button>
              : <a className="crh-act" href={n.href} data-primary={i === 0 ? "true" : undefined}>{n.action}</a>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Which sign-up channels bring customers, not just sign-ups (pure). Each recorded sign-up source
 * is followed to what that person's workspaces did afterwards: created one, ran a deployment,
 * paid. Read-only; nothing here changes a record.
 */
import { CHANNEL_LABEL, type SignupChannel } from "@/lib/growth/firstTouch";

export interface SignupRecord { userId: string; at: string; channel: SignupChannel; landing: string; campaign: string | null }
export interface UserOutcome { workspace: boolean; deployed: boolean; paying: boolean; paidCents: number }

export interface ChannelRow {
  channel: SignupChannel; label: string; signups: number; workspaces: number; deployed: number; paying: number; paidCents: number;
  /** Share of sign-ups that ran a deployment, and that pay; null with no sign-ups. */
  deployedPct: number | null; payingPct: number | null;
}
export interface PageRow { key: string; signups: number; deployed: number; paying: number }
export interface ChannelQuality {
  days: number; signups: number; deployed: number; paying: number; paidCents: number;
  channels: ChannelRow[]; landings: PageRow[]; campaigns: PageRow[];
  /** The channel with the most paying sign-ups (at least one), else null. */
  best: { label: string; paying: number } | null;
}

const NONE: UserOutcome = { workspace: false, deployed: false, paying: false, paidCents: 0 };
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);

function topBy(records: SignupRecord[], key: (r: SignupRecord) => string | null, out: (r: SignupRecord) => UserOutcome, limit: number): PageRow[] {
  const m = new Map<string, PageRow>();
  for (const r of records) {
    const k = key(r);
    if (!k) continue;
    const row = m.get(k) ?? { key: k, signups: 0, deployed: 0, paying: 0 };
    const o = out(r);
    row.signups++; if (o.deployed) row.deployed++; if (o.paying) row.paying++;
    m.set(k, row);
  }
  return [...m.values()].sort((a, b) => b.paying - a.paying || b.signups - a.signups || a.key.localeCompare(b.key)).slice(0, limit);
}

export function channelQuality(records: SignupRecord[], outcomes: ReadonlyMap<string, UserOutcome>, days: number): ChannelQuality {
  // One record per person: the earliest wins if a source was ever recorded twice.
  const first = new Map<string, SignupRecord>();
  for (const r of [...records].sort((a, b) => a.at.localeCompare(b.at))) if (!first.has(r.userId)) first.set(r.userId, r);
  const list = [...first.values()];
  const out = (r: SignupRecord) => outcomes.get(r.userId) ?? NONE;
  const m = new Map<SignupChannel, ChannelRow>();
  for (const r of list) {
    const row = m.get(r.channel) ?? { channel: r.channel, label: CHANNEL_LABEL[r.channel], signups: 0, workspaces: 0, deployed: 0, paying: 0, paidCents: 0, deployedPct: null, payingPct: null };
    const o = out(r);
    row.signups++; if (o.workspace) row.workspaces++; if (o.deployed) row.deployed++; if (o.paying) row.paying++; row.paidCents += Math.max(0, o.paidCents);
    m.set(r.channel, row);
  }
  const channels = [...m.values()].map((c) => ({ ...c, deployedPct: pct(c.deployed, c.signups), payingPct: pct(c.paying, c.signups) }))
    .sort((a, b) => b.paying - a.paying || b.paidCents - a.paidCents || b.signups - a.signups || a.label.localeCompare(b.label));
  const sum = (f: (c: ChannelRow) => number) => channels.reduce((s, c) => s + f(c), 0);
  const top = channels[0];
  return {
    days, signups: list.length, deployed: sum((c) => c.deployed), paying: sum((c) => c.paying), paidCents: sum((c) => c.paidCents),
    channels,
    landings: topBy(list, (r) => r.landing, out, 10),
    campaigns: topBy(list, (r) => r.campaign, out, 10),
    best: top && top.paying > 0 ? { label: top.label, paying: top.paying } : null,
  };
}

/**
 * Pure access-review report builder.
 *
 * Quarterly access reviews require auditors to certify that every
 * user still needs every role they hold. This module folds raw
 * "user → role → last_used" rows into a per-user review card:
 *   - keep_recommended (used recently),
 *   - revoke_recommended (unused for X days),
 *   - investigate (never used since granted).
 *
 * Pure / deterministic. No DB.
 */

export interface AccessGrant {
  userId: string;
  userLabel: string;
  role: string;
  grantedAt: string;             // ISO
  lastUsedAt: string | null;     // ISO or null
}

export interface ReviewRow {
  userId: string;
  userLabel: string;
  role: string;
  grantedAgeDays: number;
  /** Null when never used. */
  lastUsedAgeDays: number | null;
  recommendation: "keep" | "revoke" | "investigate";
  reason: string;
}

export interface AccessReviewReport {
  rows: ReviewRow[];
  totals: { keep: number; revoke: number; investigate: number };
}

const DAY_MS = 24 * 60 * 60 * 1000;

const ageDaysOf = (iso: string | null, now: Date): number | null => {
  if (iso === null) return null;
  return Math.floor((now.getTime() - new Date(iso).getTime()) / DAY_MS);
};

export function buildAccessReview(input: {
  grants: readonly AccessGrant[];
  /** Days without use before revoke is recommended. Default 90. */
  unusedRevokeDays?: number;
  /** "Now" in ISO. Default = current time. */
  now?: string;
}): AccessReviewReport {
  const now = input.now ? new Date(input.now) : new Date();
  const threshold = Math.max(1, input.unusedRevokeDays ?? 90);

  const rows: ReviewRow[] = [];
  const totals = { keep: 0, revoke: 0, investigate: 0 };

  for (const g of input.grants) {
    const grantedAgeDays = ageDaysOf(g.grantedAt, now) ?? 0;
    const lastUsedAgeDays = ageDaysOf(g.lastUsedAt, now);

    let recommendation: ReviewRow["recommendation"];
    let reason: string;
    if (lastUsedAgeDays === null) {
      if (grantedAgeDays >= threshold) {
        recommendation = "investigate";
        reason = `never used since granted ${grantedAgeDays}d ago`;
      } else {
        recommendation = "keep";
        reason = `granted ${grantedAgeDays}d ago; new — give it time to be used`;
      }
    } else if (lastUsedAgeDays >= threshold) {
      recommendation = "revoke";
      reason = `last used ${lastUsedAgeDays}d ago (>= ${threshold}d threshold)`;
    } else {
      recommendation = "keep";
      reason = `used ${lastUsedAgeDays}d ago`;
    }

    rows.push({
      userId: g.userId,
      userLabel: g.userLabel,
      role: g.role,
      grantedAgeDays,
      lastUsedAgeDays,
      recommendation,
      reason,
    });
    totals[recommendation] += 1;
  }

  rows.sort((a, b) => {
    const rank: Record<ReviewRow["recommendation"], number> = { revoke: 0, investigate: 1, keep: 2 };
    if (rank[a.recommendation] !== rank[b.recommendation]) {
      return rank[a.recommendation] - rank[b.recommendation];
    }
    return a.userLabel < b.userLabel ? -1 : 1;
  });

  return { rows, totals };
}

/** One member's access, as listed in the workspace access review export. */
export interface AccessReviewMember {
  userId: string;
  email: string;
  name: string | null;
  role: string;
  customRoleId: string | null;
  grantedAt: string;
  /** Latest recorded activity: an audit event by this person or a desktop session check-in. Web page views are not recorded. */
  lastActivityAt: string | null;
}

export interface AccessReviewExport {
  generatedAt: string;
  unusedRevokeDays: number;
  members: Array<AccessReviewMember & Pick<ReviewRow, "grantedAgeDays" | "lastUsedAgeDays" | "recommendation" | "reason">>;
  totals: AccessReviewReport["totals"];
}

/** Joins members with the pure review so each row carries its recommendation. */
export function buildAccessReviewExport(members: readonly AccessReviewMember[], now: Date, unusedRevokeDays = 90): AccessReviewExport {
  const report = buildAccessReview({ grants: members.map((m) => ({ userId: m.userId, userLabel: m.email, role: m.role, grantedAt: m.grantedAt, lastUsedAt: m.lastActivityAt })), unusedRevokeDays, now: now.toISOString() });
  const byKey = new Map(members.map((m) => [`${m.userId}\u0000${m.role}`, m]));
  return {
    generatedAt: now.toISOString(),
    unusedRevokeDays: Math.max(1, unusedRevokeDays),
    members: report.rows.map((r) => {
      const m = byKey.get(`${r.userId}\u0000${r.role}`)!;
      return { ...m, grantedAgeDays: r.grantedAgeDays, lastUsedAgeDays: r.lastUsedAgeDays, recommendation: r.recommendation, reason: r.reason };
    }),
    totals: report.totals,
  };
}

/** CSV for auditors; cells a spreadsheet would run as a formula are prefixed with an apostrophe. */
export function accessReviewCsv(e: AccessReviewExport): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["email", "name", "role", "custom_role_id", "granted_at", "last_activity_at", "granted_age_days", "last_activity_age_days", "recommendation", "reason"];
  const body = e.members.map((m) => [m.email, m.name, m.role, m.customRoleId, m.grantedAt, m.lastActivityAt, m.grantedAgeDays, m.lastUsedAgeDays, m.recommendation, m.reason].map(cell).join(","));
  return [head.join(","), ...body].join("\n") + "\n";
}

import { decodeFirstTouch, FIRST_TOUCH_COOKIE, SIGNUP_SOURCE_AUDIT_ACTION } from "./firstTouch";

/** An account counts as new for attribution only if it was created this recently. */
export const NEW_ACCOUNT_WINDOW_MS = 10 * 60 * 1000;

export interface SignupSourceDb {
  user: { findUnique(args: { where: { id: string }; select: { createdAt: true } }): Promise<{ createdAt: Date } | null> };
  auditLog: {
    findFirst(args: { where: { action: string; metadata: { path: string[]; equals: string } }; select: { id: true } }): Promise<{ id: string } | null>;
    create(args: { data: { action: string; actor: string; metadata: Record<string, unknown> } }): Promise<unknown>;
  };
}

/**
 * Records which channel brought a brand-new account, once, when the visitor
 * accepted measurement (the cookie only exists then). Used by sign-ups that do
 * not go through the email sign-up route: Google, GitHub and GitLab. Never throws.
 */
export async function recordOAuthSignupSource(
  db: SignupSourceDb,
  input: { userId: string; cookieValue: string | undefined; provider: string; now?: Date },
): Promise<"recorded" | "skipped"> {
  try {
    const touch = decodeFirstTouch(input.cookieValue);
    if (!touch) return "skipped";
    const user = await db.user.findUnique({ where: { id: input.userId }, select: { createdAt: true } });
    const now = input.now ?? new Date();
    if (!user || now.getTime() - user.createdAt.getTime() > NEW_ACCOUNT_WINDOW_MS) return "skipped";
    const existing = await db.auditLog.findFirst({ where: { action: SIGNUP_SOURCE_AUDIT_ACTION, metadata: { path: ["userId"], equals: input.userId } }, select: { id: true } });
    if (existing) return "skipped";
    await db.auditLog.create({ data: { action: SIGNUP_SOURCE_AUDIT_ACTION, actor: "system", metadata: { userId: input.userId, via: input.provider, ...touch } } });
    return "recorded";
  } catch {
    return "skipped";
  }
}

/** Reads the first-touch cookie from the current request, if any. Never throws. */
export async function readFirstTouchCookie(): Promise<string | undefined> {
  try {
    const { cookies } = await import("next/headers");
    return (await cookies()).get(FIRST_TOUCH_COOKIE)?.value;
  } catch {
    return undefined;
  }
}

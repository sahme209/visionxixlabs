import { encodeFirstTouch, FIRST_TOUCH_COOKIE, FIRST_TOUCH_MAX_AGE_SECONDS, readFirstTouch } from "./firstTouch";

function hasCookie(): boolean {
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${FIRST_TOUCH_COOKIE}=`));
}

/**
 * Remembers how this visitor first reached the site. Call only after the
 * visitor accepted measurement. Never overwrites an existing first touch.
 */
export function rememberFirstTouch(): void {
  if (typeof window === "undefined") return;
  try {
    if (hasCookie()) return;
    const touch = readFirstTouch(window.location.href, document.referrer, new Date());
    if (!touch) return;
    document.cookie = `${FIRST_TOUCH_COOKIE}=${encodeFirstTouch(touch)}; Max-Age=${FIRST_TOUCH_MAX_AGE_SECONDS}; Path=/; SameSite=Lax; Secure`;
  } catch { /* cookies can be denied; attribution is optional */ }
}

/** Removes the remembered first touch when measurement is declined or withdrawn. */
export function forgetFirstTouch(): void {
  if (typeof window === "undefined") return;
  try {
    if (hasCookie()) document.cookie = `${FIRST_TOUCH_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax; Secure`;
  } catch { /* nothing to remove */ }
}

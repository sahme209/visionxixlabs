/**
 * Headers for a status badge drawn after its data could not be read. A badge must still be an
 * image (a README can't show an error), but that fallback must not outlive the failed read:
 * never stored by a browser, CDN or image proxy (GitHub's camo honours this), and no ETag, so a
 * moment's database error is never pinned for minutes or replayed as a 304 later.
 */
export const UNREAD_BADGE_HEADERS = {
  "content-type": "image/svg+xml; charset=utf-8",
  "cache-control": "no-store",
} as const;

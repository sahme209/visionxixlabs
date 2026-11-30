/**
 * An absolute URL on the site's public origin for a redirect after a form post.
 *
 * Building it from req.url can produce the server's own host (for example localhost behind a
 * proxy or in local development), which drops the user's session cookie and signs them out.
 * NEXTAUTH_URL is the origin users actually browse; req.url is only the fallback.
 */
export function publicUrl(path: string, req: { url: string }): URL {
  const configured = process.env.NEXTAUTH_URL?.trim();
  let base = req.url;
  if (configured) {
    try { base = new URL(configured).origin; } catch { /* malformed setting: keep req.url */ }
  }
  return new URL(path, base);
}

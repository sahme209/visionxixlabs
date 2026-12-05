import type { ReactNode } from "react";

/**
 * The one calm notice for a failed read or save: a neutral row, a small status dot and an
 * optional Try again. Never a loose red line or a tinted banner.
 */
export function Notice({ children, onRetry, retryLabel = "Try again", busy, tone = "danger", className = "" }: {
  children: ReactNode; onRetry?: () => void; retryLabel?: string; busy?: boolean; tone?: "danger" | "warning"; className?: string;
}) {
  return (
    <div role="alert" data-tone={tone} className={`read-notice ${className}`.trim()}>
      <span aria-hidden="true" className="read-notice-dot" />
      <p>{children}</p>
      {onRetry && <button type="button" disabled={busy} onClick={onRetry} className="read-notice-retry">{busy ? "Checking…" : retryLabel}</button>}
    </div>
  );
}

/**
 * Grey placeholder rows shown while a list is loading. The bars are decorative;
 * assistive technology hears only the label through the busy status region.
 */
export interface SkeletonRowsProps {
  /** Number of placeholder rows (clamped to 1–12, default 5). */
  rows?: number;
  /** Screen-reader text, e.g. "Loading apps". */
  label: string;
}

const widths = ["72%", "58%", "84%", "64%", "76%", "52%"];

export function SkeletonRows({ rows = 5, label }: SkeletonRowsProps) {
  const count = Math.min(12, Math.max(1, Math.floor(Number.isFinite(rows) ? rows : 5)));
  return (
    <div className="studio-skeleton" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="studio-skeleton-row" aria-hidden="true">
          <span className="studio-skeleton-bar studio-skeleton-bar-icon" />
          <span className="studio-skeleton-bar" style={{ width: widths[index % widths.length] }} />
        </div>
      ))}
    </div>
  );
}

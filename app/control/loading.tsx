export default function ControlLoading() {
  return (
    <div role="status" aria-live="polite" aria-label="Loading workspace" className="cockpit-skeleton max-w-5xl">
      <i aria-hidden className="h-6 w-48" />
      <i aria-hidden className="mt-3 h-3 w-2/3" />
      <div aria-hidden className="cockpit-pulse mt-8">{[0, 1, 2, 3].map((item) => <i key={item} className="h-28 rounded-xl" />)}</div>
      <i aria-hidden className="mt-4 h-64 rounded-xl" />
      <span className="sr-only">Loading workspace…</span>
    </div>
  );
}

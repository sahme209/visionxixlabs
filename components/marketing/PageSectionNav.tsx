/**
 * "On this page" bar for long marketing pages. It sticks under the site
 * navigation so a reader can jump between parts instead of scrolling the
 * whole page. Plain anchors: it works without JavaScript.
 */
export function PageSectionNav({ items }: { items: ReadonlyArray<{ href: `#${string}`; label: string }> }) {
  return (
    <nav aria-label="On this page" className="craft-page-nav">
      <ul>
        {items.map((item) => <li key={item.href}><a href={item.href}>{item.label}</a></li>)}
      </ul>
    </nav>
  );
}

import { useRef, type ComponentType, type KeyboardEvent, type ReactNode } from "react";

export interface PageTab<T extends string> {
  id: T; label: string; count?: number; hint?: string;
  /** Optional leading icon. Hidden unless the surrounding surface opts in (see `.studio-page-tab-icon`). */
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean; strokeWidth?: number }>;
  /** Spoken in place of the bare number, e.g. "2 running now". */
  countLabel?: string;
  /** Something is happening now: the count gets a gentle pulse (still under reduced motion). */
  live?: boolean;
}

/**
 * Tabs at the top of a long page so it reads one stage at a time instead of one long scroll.
 * Panels stay mounted (hidden) so drafts, filters and running observations survive switching.
 */
export function PageTabs<T extends string>({ idPrefix: prefix, label, tabs, current, onChange, className = "" }: {
  /** Shared with each PageTabPanel so tabs and panels reference each other. */
  idPrefix: string;
  label: string;
  tabs: readonly PageTab<T>[];
  current: T;
  onChange: (tab: T) => void;
  className?: string;
}) {
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : undefined;
    if (next === undefined) return;
    event.preventDefault();
    onChange(tabs[next].id);
    buttons.current.get(tabs[next].id)?.focus();
  }
  return <div role="tablist" aria-label={label} className={`studio-page-tabs ${className}`}>
    {tabs.map((tab, index) => <button key={tab.id} type="button" role="tab" id={pageTabId(prefix, tab.id)}
      ref={node => { if (node) buttons.current.set(tab.id, node); else buttons.current.delete(tab.id); }}
      aria-selected={tab.id === current} aria-controls={pageTabPanelId(prefix, tab.id)} tabIndex={tab.id === current ? 0 : -1}
      title={tab.hint} onClick={() => onChange(tab.id)} onKeyDown={event => move(event, index)}>
      {tab.icon && <tab.icon aria-hidden className="studio-page-tab-icon" strokeWidth={1.75} />}{tab.label}{tab.count !== undefined && <span className={tab.live ? "studio-page-tab-count studio-page-tab-count-live" : "studio-page-tab-count"}>
        <span aria-hidden={tab.countLabel ? true : undefined}>{tab.count}</span>{tab.countLabel && <span className="sr-only">{tab.countLabel}</span>}</span>}
    </button>)}
  </div>;
}

/** A panel for one page tab. Hidden (not unmounted) while another tab is selected. */
export function PageTabPanel({ tabsPrefix, id, current, children, className = "" }: { tabsPrefix: string; id: string; current: string; children: ReactNode; className?: string }) {
  return <div role="tabpanel" id={pageTabPanelId(tabsPrefix, id)} aria-labelledby={pageTabId(tabsPrefix, id)} hidden={id !== current} className={`studio-page-tab-panel ${className}`}>{children}</div>;
}

export function pageTabId(prefix: string, id: string) { return `${prefix}-tab-${id}`; }
export function pageTabPanelId(prefix: string, id: string) { return `${prefix}-panel-${id}`; }

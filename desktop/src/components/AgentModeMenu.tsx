import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface AgentModeOption { id: string; label: string; description: string }

const MENU_WIDTH = 300, GAP = 8, EDGE = 4;
export interface ModeMenuPlace { left: number; top?: number; bottom?: number; maxHeight: number }
/** Where the menu goes: above the button when there is room (or more room than below), else below; never past the window edges. */
export function placeModeMenu(button: { top: number; bottom: number; left: number }, viewportHeight: number, viewportWidth = Number.POSITIVE_INFINITY): ModeMenuPlace {
  const left = Math.max(EDGE, Math.min(button.left, viewportWidth - MENU_WIDTH - GAP));
  const above = button.top - GAP - EDGE, below = viewportHeight - button.bottom - GAP - EDGE;
  return above >= 400 || above >= below
    ? { left, bottom: viewportHeight - button.top + GAP, maxHeight: above }
    : { left, top: button.bottom + GAP, maxHeight: below };
}

/** Mode picker inside the composer, like Cursor's "Agent ▾": one quiet pill that opens a short menu with what each mode does. */
export function AgentModeMenu({ modes, value, onChange, disabled = false }: { modes: readonly AgentModeOption[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<Array<HTMLButtonElement | null>>([]);
  const popover = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ModeMenuPlace | null>(null);
  const current = modes.find(mode => mode.id === value) ?? modes[0];

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { const target = event.target as Node; if (!root.current?.contains(target) && !popover.current?.contains(target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  // The menu lives in document.body with a fixed position, so a scrolling composer or chat column can't cut options off.
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => { const rect = trigger.current?.getBoundingClientRect(); if (rect) setPlace(placeModeMenu(rect, window.innerHeight, window.innerWidth)); };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [open]);
  useEffect(() => { if (open) items.current[active]?.focus(); }, [open, active]);

  function openMenu() {
    if (disabled) return;
    setActive(Math.max(0, modes.findIndex(mode => mode.id === value)));
    setOpen(true);
  }
  function choose(id: string) { onChange(id); setOpen(false); trigger.current?.focus(); }

  return <div ref={root} className="agent-mode-menu">
    <button ref={trigger} data-help-id="agent.workspace.operation-mode" type="button" className="agent-mode-trigger" disabled={disabled}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={`Mode: ${current?.label ?? ""}`} title={current?.description}
      onClick={() => open ? setOpen(false) : openMenu()}
      onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); openMenu(); } }}>
      <span>{current?.label}</span><ChevronDown size={13} aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={popover} id={menuId} role="menu" aria-label="Agent mode" className="agent-mode-popover"
      style={{ position: "fixed", left: place?.left ?? 0, top: place?.top, bottom: place?.bottom, maxHeight: place?.maxHeight, visibility: place ? "visible" : "hidden" } as CSSProperties}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
        else if (event.key === "ArrowDown") { event.preventDefault(); setActive(index => (index + 1) % modes.length); }
        else if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => (index + modes.length - 1) % modes.length); }
        else if (event.key === "Tab") setOpen(false);
      }}>
      {modes.map((mode, index) => <button key={mode.id} ref={element => { items.current[index] = element; }} type="button" role="menuitemradio" aria-checked={mode.id === value}
        tabIndex={index === active ? 0 : -1} className="agent-mode-item" onClick={() => choose(mode.id)} onMouseEnter={() => setActive(index)}>
        <span className="agent-mode-item-label">{mode.label}{mode.id === value && <Check size={13} aria-hidden="true" />}</span>
        <span className="agent-mode-item-description">{mode.description}</span>
      </button>)}
    </div>, document.body)}
  </div>;
}

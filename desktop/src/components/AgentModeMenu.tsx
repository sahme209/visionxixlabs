import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface AgentModeOption { id: string; label: string; description: string }

/** Mode picker inside the composer, like Cursor's "Agent ▾": one quiet pill that opens a short menu with what each mode does. */
export function AgentModeMenu({ modes, value, onChange, disabled = false }: { modes: readonly AgentModeOption[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<Array<HTMLButtonElement | null>>([]);
  const current = modes.find(mode => mode.id === value) ?? modes[0];

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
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
    {open && <div id={menuId} role="menu" aria-label="Agent mode" className="agent-mode-popover"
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
    </div>}
  </div>;
}

import type { Ref } from "react";
import "./V19HelperOrb.css";

const TICKS = Array.from({ length: 48 }, (_, index) => {
  const angle = (index * Math.PI) / 24;
  const major = index % 6 === 0;
  const inner = major ? 25 : 26.4;
  return { x1: 32 + Math.cos(angle) * inner, y1: 32 + Math.sin(angle) * inner, x2: 32 + Math.cos(angle) * 28.4, y2: 32 + Math.sin(angle) * 28.4, major };
});

/**
 * The V19 AI launcher: a small instrument in the Agent Core family, not a plain pill. A dark dial with
 * a tick ring, a cool light that sweeps round it and the Agent capsule at the centre whose light breathes.
 * The name slides out beside it on hover or keyboard focus (and once, briefly, when it first appears),
 * so it never sits over the page. It shows that V19 AI is ready; it never reads, sends or decides
 * anything. With reduced motion everything is drawn once and stays still. Shared by desktop and cockpit.
 * No hooks on purpose: the cockpit imports this file across the desktop package boundary, so it must
 * not depend on which React copy it resolves (React 19 passes `ref` as a plain prop).
 */
const id = "v19-orb";

export function V19HelperOrb({ name, pageLabel, onOpen, ref }: { name: string; pageLabel: string; onOpen: () => void; ref?: Ref<HTMLButtonElement> }) {
    return (
      <button ref={ref} type="button" className="v19-orb" onClick={onOpen} aria-label={`Ask ${name} about ${pageLabel}`}>
        <span className="v19-orb-label" aria-hidden="true">
          <span className="v19-orb-name">Ask {name}</span>
          <span className="v19-orb-sub"><span className="v19-orb-ready">Ready</span> · {pageLabel}</span>
        </span>
        <span className="v19-orb-dial" aria-hidden="true">
          <svg viewBox="0 0 64 64" width="56" height="56">
            <defs>
              <radialGradient id={`${id}-disk`} cx="50%" cy="45%" r="60%">
                <stop offset="0%" stopColor="#15202c" />
                <stop offset="70%" stopColor="#0b0e12" />
                <stop offset="100%" stopColor="#07080a" />
              </radialGradient>
              <linearGradient id={`${id}-sweep`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#9cd4ff" stopOpacity="0" />
                <stop offset="100%" stopColor="#9cd4ff" stopOpacity="1" />
              </linearGradient>
            </defs>
            <circle cx="32" cy="32" r="31" fill={`url(#${id}-disk)`} className="v19-orb-rim" />
            <g className="v19-orb-ticks">
              {TICKS.map((tick, index) => <line key={index} x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2} data-major={tick.major ? "true" : undefined} />)}
            </g>
            <circle cx="32" cy="32" r="21.5" className="v19-orb-track" />
            <g className="v19-orb-sweep">
              <path d="M 10.5 32 A 21.5 21.5 0 0 1 42.75 13.38" stroke={`url(#${id}-sweep)`} />
              <path d="M 53.5 32 A 21.5 21.5 0 0 1 47.2 47.2" className="v19-orb-echo" />
              <circle cx="42.75" cy="13.38" r="1.5" className="v19-orb-spark" />
            </g>
            <circle cx="32" cy="32" r="16.5" className="v19-orb-inner" />
            <path d="M14.5 32 H21.5 M42.5 32 H49.5" className="v19-orb-rail" />
            <rect x="21.5" y="26.5" width="21" height="11" rx="5.5" className="v19-orb-capsule" />
            <rect x="27.5" y="30.4" width="9" height="3.2" rx="1.6" className="v19-orb-light" />
          </svg>
        </span>
      </button>
    );
}

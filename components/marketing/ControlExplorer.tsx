"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

export type ExplorerControl = { title: string; text: string; href: string; image: string; where: string };

/**
 * Enterprise readiness: pick a control, see the real screen it lives on.
 * Screens are product screenshots with sample data.
 */
export function ControlExplorer({ controls }: { controls: ReadonlyArray<ExplorerControl> }) {
  const [index, setIndex] = useState(0);
  const c = controls[index];
  return (
    <div className="v19-ctl">
      <div role="tablist" aria-label="Controls" aria-orientation="vertical" className="v19-ctl-list">
        {controls.map((item, i) => (
          <button key={item.title} type="button" role="tab" id={`v19-ctl-tab-${i}`} aria-selected={i === index} aria-controls="v19-ctl-panel" onClick={() => setIndex(i)}>
            <i aria-hidden="true" />
            <span>{item.title}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id="v19-ctl-panel" aria-labelledby={`v19-ctl-tab-${index}`} className="v19-ctl-panel">
        <div key={c.image + index} className="v19-ctl-shot">
          <Image src={c.image} alt={`${c.where}, shown with sample data`} width={1600} height={1000} sizes="(min-width: 1024px) 760px, 92vw" />
        </div>
        <div className="v19-ctl-copy">
          <p className="v19-ctl-where">{c.where}</p>
          <p className="v19-ctl-text">{c.text}</p>
          <Link href={c.href} prefetch={false} className="v19-ctl-link">Read the guide</Link>
        </div>
      </div>
    </div>
  );
}

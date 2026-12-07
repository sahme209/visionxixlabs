/**
 * Desktop wrapper for Keyholders in Settings → Permissions: who holds which keys, as rings around the
 * centre of power, with the ranked "needs you" list beside it. Layout (lib/iam/keyholders.ts) and
 * drawing (keyholdersRender.ts) are shared with the cockpit; this owns the clock, the width and the open
 * dot. Steps that only the cockpit can take (access reviews, allowed domains) open the cockpit page.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/iam/keyholders.css";
import "../../../lib/closeUp/closeUp.css";
import { buildKeyholders, khCloseUp, type KhInvite, type KhMember, type KhNeedKind } from "../../../lib/iam/keyholders";
import { renderKeyholders, type KhAction, type KhH } from "../../../lib/iam/keyholdersRender";

export function Keyholders({ members, invites, actionFor }: { members: readonly KhMember[]; invites: readonly KhInvite[] | null; actionFor?: (kind: KhNeedKind) => KhAction }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [now, setNow] = useState(() => new Date());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const scene = useMemo(() => buildKeyholders({ members, invites, now, width: width - 34 }), [members, invites, now, width]);
  const closeUp = useMemo(() => (selectedId ? khCloseUp({ members, invites, now }, selectedId) : null), [members, invites, selectedId, now]);
  if (members.length === 0) return null;
  return <div ref={box} className="mb-4">{renderKeyholders(createElement as unknown as KhH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp, actionFor })}</div>;
}

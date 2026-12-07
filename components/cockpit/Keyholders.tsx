"use client";
/**
 * Cockpit wrapper for Keyholders on Members: who holds which keys, as rings around the centre of power,
 * with the ranked "needs you" list beside it. Layout (lib/iam/keyholders.ts) and drawing
 * (keyholdersRender.ts) are shared with the desktop app; this owns the clock, the width, the open dot
 * and where each next step goes on this page.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/iam/keyholders.css";
import "@/lib/closeUp/closeUp.css";
import { buildKeyholders, khCloseUp, type KhInvite, type KhMember, type KhNeedKind } from "@/lib/iam/keyholders";
import { renderKeyholders, type KhAction, type KhH } from "@/lib/iam/keyholdersRender";

const HREF: Record<KhNeedKind, string> = {
  second_admin: "#invite-heading",
  inactive_power: "/control/access?tab=reviews",
  inactive: "/control/access?tab=reviews",
  outside_domains: "#email-domains",
  invite_expiring: "#pending-invites-heading",
  access_requests: "#access-requests",
};

export function Keyholders({ members, invites, accessRequests }: { members: KhMember[]; invites: KhInvite[]; accessRequests: number | null }) {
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
  // The card has 16px of padding and a 1px border on each side.
  const scene = useMemo(() => buildKeyholders({ members, invites, accessRequests, now, width: width - 34 }), [members, invites, accessRequests, now, width]);
  const closeUp = useMemo(() => (selectedId ? khCloseUp({ members, invites, now }, selectedId) : null), [members, invites, selectedId, now]);
  const actionFor = (kind: KhNeedKind): KhAction => ({ href: HREF[kind] });
  return <div ref={box} className="mb-6">{renderKeyholders(createElement as unknown as KhH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp, actionFor })}</div>;
}

"use client";

import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/iam/borrowedTime.css";
import { buildBorrowedTime, type BtGrant } from "@/lib/iam/borrowedTime";
import { renderBorrowedTime, type BtH } from "@/lib/iam/borrowedTimeRender";

/** A fixed sample afternoon, so the picture is the same for every visitor. Nothing is fetched. */
const NOW = new Date("2026-12-01T14:10:00Z");
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 1, h, m)).toISOString();
const grant = (g: Partial<BtGrant> & Pick<BtGrant, "id" | "userLabel" | "role" | "minutes" | "status" | "requestedAt" | "expiresAt">): BtGrant => ({ breakGlass: false, needsReview: false, ...g });

const SAMPLE: readonly BtGrant[] = [
  grant({ id: "g1", userLabel: "Priya N.", role: "admin", minutes: 120, status: "expired", reason: "Rotate the staging database password", requestedAt: at(7, 50), activatedAt: at(8), expiresAt: at(10) }),
  grant({ id: "g2", userLabel: "Marcus L.", role: "operator", minutes: 120, status: "revoked", reason: "Restart the payments worker", requestedAt: at(9, 20), activatedAt: at(9, 30), expiresAt: at(11, 30), endedAt: at(10, 40) }),
  grant({ id: "g3", userLabel: "Dana K.", role: "admin", minutes: 60, status: "expired", breakGlass: true, needsReview: true, reason: "Checkout outage", requestedAt: at(11, 5), activatedAt: at(11, 5), expiresAt: at(12, 5) }),
  grant({ id: "g4", userLabel: "Aiko T.", role: "admin", minutes: 120, status: "active", reason: "Add the new production region", requestedAt: at(13, 20), activatedAt: at(13, 30), expiresAt: at(15, 30) }),
  grant({ id: "g5", userLabel: "Sam R.", role: "security_reviewer", minutes: 90, status: "pending", reason: "Quarterly access review", requestedAt: at(14, 5), expiresAt: null }),
];

/** The Borrowed time picture with sample loans, in the neutral public palette. */
export function BorrowedTimeSample() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - 32 - w) > 1 ? Math.max(640, Math.round(entry.contentRect.width) - 32) : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const scene = useMemo(() => buildBorrowedTime({ grants: SAMPLE, now: NOW, width, hoursBack: 7, standing: 1, timeZone: "UTC" }), [width]);
  return (
    <div ref={box} className="craft-borrowed-time" data-palette="neutral">
      {renderBorrowedTime(createElement as unknown as BtH, scene)}
    </div>
  );
}

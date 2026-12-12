"use client";
/**
 * Cockpit wrapper for the Open water picture: when changes can go out, per environment, across the days
 * around now. The layout (lib/releaseops/openWater.ts) and drawing (openWaterRender.ts) are shared with
 * the desktop app; this owns the width, the clock and the viewer's own midnight.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "@/lib/releaseops/openWater.css";
import "@/lib/closeUp/closeUp.css";
import { buildOpenWater, owCloseUp, type OwBooked, type OwDeploy, type OwEnvironment, type OwRefusal } from "@/lib/releaseops/openWater";
import { renderOpenWater, type OwH } from "@/lib/releaseops/openWaterRender";
import { upcomingSlots, type CalendarEnvironment, type CalendarPolicy, type CalendarSlot } from "@/lib/deployCalendar/calendarKernel";
import { slotFirstWarning, slotsAsBooked } from "@/lib/deployCalendar/calendarPresentation";

const DAYS_BACK = 3;
const DAYS = 7;

export function OpenWater({ environments, deploys, refusals, booked, calendar, readAt, calendarHref }: { environments: readonly OwEnvironment[]; deploys?: readonly OwDeploy[] | null; refusals?: readonly OwRefusal[] | null; booked?: readonly OwBooked[]; /** The deploy calendar as read; its booked slots are drawn as bars, checked against the viewer's clock. */ calendar?: { slots: readonly CalendarSlot[]; environments: readonly CalendarEnvironment[]; policy: CalendarPolicy }; readAt?: string; /** Where booked slots are kept; adds "See it on the deploy calendar" to a slot's close-up. */ calendarHref?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  // Null until mounted: day boundaries are the viewer's, which the server can't know.
  const [now, setNow] = useState<Date | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(entry.contentRect.width - w) > 1 ? entry.contentRect.width : w)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [readAt]);
  const scene = useMemo(() => {
    if (!now) return null;
    const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - DAYS_BACK);
    const slots = calendar ? slotsAsBooked(upcomingSlots(calendar.slots, calendar.environments, calendar.policy, now), slotFirstWarning) : [];
    return buildOpenWater({ environments, deploys: deploys ?? [], refusals: refusals ?? [], booked: [...(booked ?? []), ...slots], now, from, days: DAYS, width: width - 34 });
  }, [environments, deploys, refusals, booked, calendar, now, width]);
  const closeUp = useMemo(() => (scene && now && selectedId ? owCloseUp(scene, selectedId, now) : null), [scene, now, selectedId]);
  if (environments.length === 0) return null;
  return (
    <div ref={box}>
      {scene ? renderOpenWater(createElement as unknown as OwH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp, onOpenBooked: calendarHref ? () => window.location.assign(calendarHref) : undefined }) : null}
      {scene && (deploys === null || refusals === null) ? <p role="status" className="mt-2 text-xs text-zinc-400">{deploys === null && refusals === null ? "Deploys and refusals" : deploys === null ? "Deploys" : "Refusals"} could not be read, so they are not drawn.</p> : null}
    </div>
  );
}

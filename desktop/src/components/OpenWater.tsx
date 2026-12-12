/**
 * Desktop wrapper for the Open water picture: when changes can go out, per environment, across the days
 * around now. The layout (lib/releaseops/openWater.ts) and drawing (openWaterRender.ts) are shared with
 * the cockpit; this owns the width, the clock and the viewer's own midnight.
 */
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import "../../../lib/releaseops/openWater.css";
import "../../../lib/closeUp/closeUp.css";
import { buildOpenWater, owBookable, owCloseUp, type OpenWaterData, type OwBooked, type OwDeploy, type OwEnvironment, type OwRefusal } from "../../../lib/releaseops/openWater";
import { renderOpenWater, type OwH } from "../../../lib/releaseops/openWaterRender";
import { desktopClient } from "../lib/desktopClient";

const DAYS_BACK = 3;
const DAYS = 7;

export function OpenWater({ environments, deploys, refusals, booked, readAt, daysBack = DAYS_BACK, days = DAYS, onBook }: { environments: readonly OwEnvironment[]; deploys?: readonly OwDeploy[] | null; refusals?: readonly OwRefusal[] | null; booked?: readonly OwBooked[]; readAt?: string; daysBack?: number; days?: number; onBook?: (environmentId: string, startsAt: Date) => void }) {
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
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [readAt]);
  const scene = useMemo(() => {
    if (!now) return null;
    const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - daysBack);
    return buildOpenWater({ environments, deploys: deploys ?? [], refusals: refusals ?? [], booked, now, from, days, width: width - 34 });
  }, [environments, deploys, refusals, booked, now, width, daysBack, days]);
  const closeUp = useMemo(() => (scene && now && selectedId ? owCloseUp(scene, selectedId, now) : null), [scene, now, selectedId]);
  // An open window that has not ended can be booked from its close-up; the form opens on that environment and start.
  const bookable = useMemo(() => (onBook && scene && now && closeUp && selectedId ? owBookable(scene, selectedId, now) : null), [onBook, scene, now, closeUp, selectedId]);
  if (environments.length === 0) return null;
  return (
    <div ref={box}>
      {scene ? renderOpenWater(createElement as unknown as OwH, scene, { selectedId: closeUp ? selectedId : null, onSelect: setSelectedId, closeUp, onBook: bookable && onBook ? () => { onBook(bookable.environmentId, new Date(bookable.startsAt)); setSelectedId(null); } : undefined }) : null}
      {scene && (deploys === null || refusals === null) ? <p role="status" className="mt-2 text-xs text-zinc-400">{deploys === null && refusals === null ? "Deploys and refusals" : deploys === null ? "Deploys" : "Refusals"} could not be read, so they are not drawn.</p> : null}
    </div>
  );
}

/**
 * Deployments → Calendar: loads the picture's data and adds the submitted change requests as booked
 * marks at the start of their windows. Draws nothing while loading or when the read fails; the list of
 * scheduled changes below it keeps working on its own.
 */
export function OpenWaterPanel({ booked, slots = [], daysBack, days, refreshKey, onBook }: { booked: ReadonlyArray<{ environment: string; at: string; label: string }>; slots?: readonly OwBooked[]; daysBack?: number; days?: number; refreshKey?: number; onBook?: (environmentId: string, startsAt: Date) => void }) {
  const [data, setData] = useState<OpenWaterData | null>(null);
  useEffect(() => {
    let live = true;
    void desktopClient.openWater().then((r) => { if (live && r.ok) setData(r.data); }).catch(() => undefined);
    return () => { live = false; };
  }, [refreshKey]);
  const marks = useMemo(() => {
    if (!data) return [];
    const idByName = new Map(data.environments.map((e) => [e.name.toLowerCase(), e.id]));
    return booked.flatMap((b): OwBooked[] => { const id = idByName.get(b.environment.toLowerCase()); return id ? [{ environmentId: id, at: b.at, label: b.label }] : []; }).concat(slots);
  }, [data, booked, slots]);
  if (!data) return null;
  return <div className="mb-4"><OpenWater environments={data.environments} deploys={data.deploys} refusals={data.refusals} booked={marks} readAt={data.readAt} daysBack={daysBack} days={days} onBook={onBook} /></div>;
}

"use client";
/** The cockpit Batch page (/control/batch): the shared V19 Batch panel over /api/control/batch. */
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { V19BatchPanel, type V19BatchApi } from "@/components/shared/V19BatchPanel";

async function call<T>(init?: RequestInit, query = ""): Promise<{ ok: true; data: T } | { ok: false; error: string; message?: string | null }> {
  try {
    const res = await fetch(`/api/control/batch${query ? `?${query}` : ""}`, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    const json = await res.json().catch(() => null) as { ok?: boolean; data?: T; error?: string; message?: string | null } | null;
    if (json?.ok) return { ok: true, data: json.data as T };
    return { ok: false, error: json?.error ?? `http_${res.status}`, message: json?.message ?? null };
  } catch {
    return { ok: false, error: "batch_unavailable" };
  }
}

export function V19BatchCockpit() {
  const router = useRouter();
  const api = useMemo<V19BatchApi>(() => ({
    surface: "cockpit",
    read: <T,>(query: string) => call<T>(undefined, query),
    act: <T,>(body: Record<string, unknown>) => call<T>({ method: "POST", body: JSON.stringify(body) }),
    openHosting: () => router.push("/control/hosting"),
  }), [router]);
  return <V19BatchPanel api={api} />;
}

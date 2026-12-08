"use client";

/**
 * "Let V19 run a server" on the cockpit's Hosting page, next to adding your own server (which stays
 * free). The price and the 30 days are on the button; the dates when a server stops and is deleted
 * are shown on every server before they happen. Nothing renews on its own. Shown only when V19-run
 * servers are available, or when the workspace already has some to manage.
 */
import { useCallback, useEffect, useState } from "react";

type Size = { size: "small" | "medium" | "large"; label: string; priceCents: number; vcpus: number; memoryGb: number; diskGb: number };
type Server = {
  id: string; name: string; sizeLabel: string; priceCents: number; phase: string; phaseLabel: string;
  paidUntil: string | null; stopsAt: string | null; deletedAfter: string | null; publicIp: string | null; canRenew: boolean;
};
type Listing = { ok: true; live: boolean; renewable?: boolean; waitReason?: string | null; canEdit: boolean; periodDays: number; graceDays: number; holdDays: number; sizes: Size[]; servers: Server[]; ownServers: number; gap?: string | null } | { ok: false; error: string };
const ENDPOINT = "/api/control/hosting/managed-servers";
const input = "mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-zinc-300";
const ERRORS: Record<string, string> = {
  server_name_invalid: "Use lowercase letters, numbers and dashes, up to 40 characters.",
  server_name_taken: "A server with this name already exists.",
  server_limit_reached: "This workspace has the most servers it can have. Remove one first.",
  managed_servers_not_available: "V19-run servers are not available yet.",
  managed_servers_notice_period: "V19-run servers open to new customers once the subprocessor notice period ends.",
  workspace_owner_required: "Only an owner or admin can start or renew a server.",
  stripe_checkout_unavailable: "Card checkout could not start. Nothing was charged; try again.",
  purchase_already_started: "A checkout for this server already started. Check the list below.",
  server_not_renewable: "This server can no longer be renewed.",
};
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

function newKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function ManagedServerPanel() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [form, setForm] = useState<{ name: string; size: Size["size"] }>({ name: "", size: "small" });
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(ENDPOINT, { cache: "no-store" }).catch(() => null);
    setListing((await res?.json().catch(() => null)) ?? { ok: false, error: "unavailable" });
  }, []);
  useEffect(() => {
    void load();
    const params = new URLSearchParams(window.location.search);
    if (params.get("v19_server") === "paid") setNote("Payment received. The server starts within about 10 minutes and then shows under Servers.");
    if (params.get("v19_server") === "cancelled") setNote("Checkout cancelled. Nothing was charged.");
  }, [load]);

  if (!listing?.ok) return null;
  const { live, canEdit, sizes, servers, ownServers, periodDays, graceDays, holdDays } = listing;
  const canRenewNow = listing.renewable ?? live;
  if (!live && servers.length === 0 && !listing.waitReason) return null;
  // Shown in full only at the moment of need: no server yet, or V19-run servers to manage.
  // A workspace that already runs its own servers sees one quiet line instead of a sales block.
  if (servers.length === 0 && ownServers > 0 && !open) {
    if (!canEdit) return null;
    return (
      <p id="v19-servers" className="mt-6 max-w-2xl text-sm text-zinc-500">
        {listing.gap ?? "Need another server without opening a cloud account?"}{" "}
        <button type="button" onClick={() => setOpen(true)} className="text-zinc-200 underline underline-offset-4 hover:text-white">Let V19 run one</button>
      </p>
    );
  }
  const chosen = sizes.find((s) => s.size === form.size) ?? sizes[0];

  async function post(payload: Record<string, unknown>) {
    setBusy(true); setNote(null);
    const res = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": newKey() }, body: JSON.stringify(payload), cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
    if (body?.ok && body.url) { window.location.assign(body.url); return; }
    setBusy(false);
    if (body?.ok) setNote("Cancelled. Nothing more will be charged; the server runs until its paid time ends.");
    else setNote(ERRORS[body?.error ?? ""] ?? "That did not work. Nothing was charged.");
    void load();
  }

  return (
    <section id="v19-servers" aria-labelledby="hosting-v19-servers" className="mt-8">
      <h2 id="hosting-v19-servers" className="text-base font-medium">Let V19 run a server</h2>
      <p className="mt-2 max-w-2xl text-sm text-zinc-400">
        {servers.length === 0 && listing.gap ? listing.gap : servers.length === 0 && ownServers === 0 ? "Your apps need a server to run on. Add any server you rent for free, or, with no cloud account of your own, let V19 start one for you." : "V19 starts a server for you, already connected."} It shows under Servers like any other, and adding your own server always stays free.
        {live ? ` Each payment covers ${periodDays} days, by card. Nothing renews on its own: we email you 7 days before the end. If you don't renew, it keeps running ${graceDays} more days, then stops; its disk is kept until day ${holdDays} after the end, then deleted. Cancel any time and nothing more is charged.` : ""}
      </p>
      {!live && listing.waitReason ? <p className="mt-2 max-w-2xl text-xs text-zinc-500">{listing.waitReason}</p> : null}
      {live && canEdit && chosen ? (
        <form onSubmit={(e) => { e.preventDefault(); void post({ action: "create", name: form.name, size: form.size }); }} className="mt-4 flex max-w-3xl flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Name<input type="text" required pattern="[a-z0-9][a-z0-9-]{0,38}[a-z0-9]?" placeholder="web-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value.toLowerCase() })} className={`${input} w-40`} /></label>
          <label className="text-xs text-zinc-400">Size
            <select value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value as Size["size"] })} className={input}>
              {sizes.map((s) => <option key={s.size} value={s.size}>{s.label}: {s.vcpus} vCPU, {s.memoryGb} GB memory, {s.diskGb} GB disk, {usd(s.priceCents)}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy} className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-sm font-medium text-black hover:bg-white disabled:opacity-50">Start {chosen.label.toLowerCase()} server, {usd(chosen.priceCents)} for {periodDays} days</button>
        </form>
      ) : null}
      {note ? <p role="status" className="mt-3 text-sm text-zinc-300">{note}</p> : null}
      {servers.length ? (
        <ul className="mt-6 max-w-3xl divide-y divide-white/5 rounded-xl border border-white/10">
          {servers.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <div>
                <p className="text-zinc-100">{s.name} · {s.sizeLabel}{s.publicIp ? ` · ${s.publicIp}` : ""}</p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {s.phaseLabel}
                  {s.paidUntil ? ` · paid until ${day(s.paidUntil)}` : ""}
                  {s.stopsAt && s.phase !== "deleted" ? ` · stops ${day(s.stopsAt)} unless renewed` : ""}
                  {s.deletedAfter && s.phase !== "deleted" ? ` · deleted after ${day(s.deletedAfter)}` : ""}
                </p>
              </div>
              {canEdit ? (
                <div className="flex gap-2">
                  {canRenewNow && s.canRenew ? <button type="button" disabled={busy} onClick={() => void post({ action: "renew", serverId: s.id })} className="inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40">Renew, {usd(s.priceCents)} for {periodDays} days</button> : null}
                  {s.phase === "running" || s.phase === "grace" ? <button type="button" disabled={busy} onClick={() => void post({ action: "cancel", serverId: s.id })} className="inline-flex min-h-8 items-center rounded-lg border border-white/12 px-3 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-40">Cancel</button> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";

/**
 * Interactive tamper test for the public Security page. It mirrors the real seal
 * chain in lib/audit/sealKernel.ts (rolling events root per window, each seal linked
 * to the previous seal hash) using the browser's SHA-256 on sample data only.
 * Tamper EVIDENCE, not prevention: edits are possible, they just stop verifying.
 */

type Ev = { id: string; text: string };
type Window = { label: string; events: Ev[] };

const SAMPLE: Window[] = [
  { label: "09:00–10:00", events: [
    { id: "e1", text: "Ana requested deploy payments-api → production" },
    { id: "e2", text: "Checks passed: 128 tests, policy ok" },
  ] },
  { label: "10:00–11:00", events: [
    { id: "e3", text: "Priya approved deploy payments-api" },
    { id: "e4", text: "Deploy completed in 3m 12s" },
  ] },
  { label: "11:00–12:00", events: [
    { id: "e5", text: "Ana rotated API key ci-runner" },
    { id: "e6", text: "Receipt exported to ticket CHG-2291" },
  ] },
];

const GENESIS = "0".repeat(64);
const TAMPERS = [
  { key: "edit", label: "Change who approved", hint: "Swap Priya for Ana in hour two." },
  { key: "delete", label: "Delete an event", hint: "Remove the key rotation in hour three." },
  { key: "reseal", label: "Rewrite a seal too", hint: "Edit hour two and recompute its seal to hide it." },
] as const;
type TamperKey = (typeof TAMPERS)[number]["key"] | "none";

async function sha(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function root(events: Ev[]): Promise<string> {
  let acc = GENESIS;
  for (const e of events) acc = await sha(`${acc}:${await sha(`${e.id}|${e.text}`)}`);
  return acc;
}
async function sealChain(ws: Window[]): Promise<string[]> {
  const out: string[] = [];
  let prev = GENESIS;
  for (let i = 0; i < ws.length; i++) {
    prev = await sha(`v19-audit-seal|${i + 1}|${ws[i].label}|${ws[i].events.length}|${await root(ws[i].events)}|${prev}`);
    out.push(prev);
  }
  return out;
}

function applyTamper(key: TamperKey): Window[] {
  const ws = SAMPLE.map((w) => ({ ...w, events: w.events.map((e) => ({ ...e })) }));
  if (key === "edit" || key === "reseal") ws[1].events[0].text = "Ana approved deploy payments-api";
  if (key === "delete") ws[2].events = ws[2].events.filter((e) => e.id !== "e5");
  return ws;
}

type Row = { label: string; events: Ev[]; stored: string; ok: boolean };

export function TamperDemo() {
  const [tamper, setTamper] = useState<TamperKey>("none");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [anchor, setAnchor] = useState<string>("");
  const current = useMemo(() => applyTamper(tamper), [tamper]);

  useEffect(() => {
    let live = true;
    (async () => {
      if (typeof crypto === "undefined" || !crypto.subtle) return;
      const original = await sealChain(SAMPLE);
      // Stored seals: the originals, except "reseal" where the attacker rewrote seal 2 in place.
      const stored = [...original];
      if (tamper === "reseal") {
        stored[1] = await sha(`v19-audit-seal|2|${current[1].label}|${current[1].events.length}|${await root(current[1].events)}|${original[0]}`);
      }
      // Walk the chain the way the real verifier does: recompute each window from the stored previous seal.
      const result: Row[] = [];
      for (let i = 0; i < current.length; i++) {
        const prev = i === 0 ? GENESIS : stored[i - 1];
        const again = await sha(`v19-audit-seal|${i + 1}|${current[i].label}|${current[i].events.length}|${await root(current[i].events)}|${prev}`);
        result.push({ label: current[i].label, events: current[i].events, stored: stored[i], ok: again === stored[i] });
      }
      if (live) { setRows(result); setAnchor(original[original.length - 1]); }
    })();
    return () => { live = false; };
  }, [current, tamper]);

  const broken = rows?.findIndex((r) => !r.ok) ?? -1;
  const latestStored = rows?.[rows.length - 1]?.stored ?? "";
  const anchorMismatch = !!rows && latestStored !== anchor;
  const verdict = !rows
    ? "Computing seals…"
    : tamper === "none"
      ? "All three seals verify. The latest seal matches the copy saved outside V19."
      : tamper === "reseal" && broken >= 0
        ? `Seal 2 was recomputed to hide the edit, so seal ${broken + 1} no longer links to it. The rewrite is detected at ${rows[broken].label}.`
      : broken >= 0
        ? `Seal ${broken + 1} no longer verifies. The change is detected at ${rows[broken].label}.`
        : anchorMismatch
          ? "Every seal recomputes, but the latest seal no longer matches the copy saved outside V19."
          : "Verified.";
  const bad = tamper !== "none";

  return (
    <div className="v19-tamper">
      <div className="v19-tamper-controls" role="group" aria-label="Try to tamper with the sample audit trail">
        {TAMPERS.map((t) => (
          <button key={t.key} type="button" aria-pressed={tamper === t.key} onClick={() => setTamper(tamper === t.key ? "none" : t.key)}>
            <strong>{t.label}</strong><span>{t.hint}</span>
          </button>
        ))}
        <button type="button" className="v19-tamper-reset" onClick={() => setTamper("none")} disabled={tamper === "none"}>Reset</button>
      </div>
      <ol className="v19-tamper-chain" aria-label="Sample seal chain">
        {(rows ?? current.map((w) => ({ label: w.label, events: w.events, stored: "", ok: true }))).map((r, i) => (
          <li key={r.label} data-state={!rows ? "pending" : r.ok ? "ok" : "broken"}>
            <div className="v19-tamper-head"><span>Seal {i + 1} · {r.label}</span><b>{!rows ? "…" : r.ok ? "Verifies" : "Broken"}</b></div>
            <ul>{r.events.map((e) => <li key={e.id} data-changed={SAMPLE[i].events.find((o) => o.id === e.id)?.text !== e.text || undefined}>{e.text}</li>)}
              {r.events.length < SAMPLE[i].events.length && <li data-removed>1 event missing</li>}</ul>
            <code title={r.stored}>{r.stored ? `${r.stored.slice(0, 10)}…${r.stored.slice(-4)}` : "……"}</code>
          </li>
        ))}
      </ol>
      <div className="v19-tamper-anchor" data-state={!rows ? "pending" : anchorMismatch ? "broken" : "ok"}>
        <span>Latest seal copied to ticket CHG-2291</span>
        <code>{anchor ? `${anchor.slice(0, 10)}…${anchor.slice(-4)}` : "……"}</code>
      </div>
      <p className="v19-tamper-verdict" role="status" data-state={bad ? "broken" : "ok"}>{verdict}</p>
      <p className="v19-tamper-note">Sample data, hashed in your browser with SHA-256. Seals make edits detectable; they do not stop someone with database access from making them. Keeping a copy of the latest seal outside V19 is what exposes a rewritten chain.</p>
    </div>
  );
}

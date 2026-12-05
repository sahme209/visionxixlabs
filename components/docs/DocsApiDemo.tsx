"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/**
 * Docs landing: a governed deploy request in three languages, with a scripted
 * replay of what the API answers. Sample data only: nothing is sent anywhere.
 * Method names match sdk/README.md and the TypeScript/Python SDKs.
 */
const LANGS = [
  {
    id: "curl",
    label: "curl",
    code: `curl -fsS -X POST https://visionxixlabs.com/api/v1/deployments \\
  -H "Authorization: Bearer $VXL_API_KEY" \\
  -H "Idempotency-Key: ci-$GITHUB_RUN_ID" \\
  -H "Content-Type: application/json" \\
  -d '{"repository":"northwind/payments-api",
       "environment":"production","ref":"main"}'`,
  },
  {
    id: "ts",
    label: "TypeScript",
    code: `const client = new VisionXIXLabs({
  apiKey: process.env.VXL_API_KEY!,
});

const res = await client.createDeployment(
  {
    repository: "northwind/payments-api",
    environment: "production",
    ref: "main",
  },
  \`ci-\${process.env.GITHUB_RUN_ID}\`,
);`,
  },
  {
    id: "py",
    label: "Python",
    code: `client = VisionXIXLabs(api_key=os.environ["VXL_API_KEY"])

res = client.create_deployment(
    "northwind/payments-api", "production",
    idempotency_key=f"ci-{os.environ['GITHUB_RUN_ID']}", ref="main",
)`,
  },
] as const;

const REPLAY = [
  { tone: "amber", status: "409", text: `{ "code": "deploy_approval_required", "approvalRequestId": "apr_7Q2…", "risk": "high" }`, note: "Production needs a second person. The pipeline waits." },
  { tone: "blue", status: "···", text: "Priya Shah (admin) approves in the cockpit", note: "The person who asked can never approve their own request." },
  { tone: "green", status: "202", text: `{ "dispatched": true, "execution": { "id": "dep_41c…", "status": "queued" } }`, note: "Same Idempotency-Key, so the retry is the same request, not a new one." },
  { tone: "green", status: "200", text: `{ "status": "completed", "conclusion": "success" }`, note: "GET /api/v1/deployments/{id} until status is completed." },
] as const;

export function DocsApiDemo() {
  const [lang, setLang] = useState<(typeof LANGS)[number]["id"]>("curl");
  const [shown, setShown] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = LANGS.find((l) => l.id === lang)!;

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const replay = () => {
    if (timer.current) clearTimeout(timer.current);
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) { setShown(REPLAY.length); return; }
    setShown(0);
    let n = 0;
    const step = () => { n += 1; setShown(n); if (n < REPLAY.length) timer.current = setTimeout(step, 900); };
    timer.current = setTimeout(step, 250);
  };

  return (
    <div className="v19-api">
      <div className="v19-api-head">
        <div role="tablist" aria-label="Request language" className="v19-api-tabs">
          {LANGS.map((l) => (
            <button key={l.id} type="button" role="tab" aria-selected={l.id === lang} aria-controls="v19-api-code" onClick={() => setLang(l.id)}>{l.label}</button>
          ))}
        </div>
        <button type="button" className="v19-api-run" onClick={replay}>{shown ? "Replay" : "Run sample"}</button>
      </div>
      <pre id="v19-api-code" role="tabpanel" tabIndex={0} className="v19-api-code"><code>{current.code}</code></pre>
      <ol className="v19-api-log" aria-live="polite" aria-label="Sample responses">
        {shown === 0 && <li className="v19-api-empty">Run the sample to see what V19 answers. Nothing is sent.</li>}
        {REPLAY.slice(0, shown).map((r) => (
          <li key={r.text} data-tone={r.tone}>
            <span className="v19-api-status">{r.status}</span>
            <span><code>{r.text}</code><small>{r.note}</small></span>
          </li>
        ))}
      </ol>
      <p className="v19-api-foot">Sample data. Read the full contract in <Link href="/docs/approval-workflow" prefetch={false}>the approval workflow guide</Link>.</p>
    </div>
  );
}

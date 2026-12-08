# V19 AI helper on every screen — December 8, 2026

A small launcher, "Ask V19 AI" with the Agent capsule, sits at the bottom right of every desktop screen
(except the Settings window) and every cockpit page. It opens a side panel that knows which page you are on.

## Which model, and what it costs

It runs on V19's own model (`v19-ai`, the fine-tuned Qwen3.5 4B published as `visionxixlabs19/v19-ai-4b-gguf`).
It never calls a paid third-party AI service.

- **Desktop:** the local `v19-ai` slot through Ollama on 127.0.0.1 (`local_model_chat`). $0, nothing leaves the
  device. If Ollama or the model is missing the panel says so and "Set up V19 AI" opens Settings → Models.
- **Cockpit:** `POST /api/control/v19-helper` asks V19's own model on V19's server (`V19_AI_URL`, else
  `V19_SUPPORT_AI_URL`, OpenAI-compatible). If neither is set or the model doesn't answer, the answer comes from the
  public docs knowledge base (no model at all) and is labelled "From the docs". Any signed-in workspace member,
  same-origin only, 20 questions a minute per person.

## What it can do

It answers, offers "Open <page>" for a listed page only, and drafts a request for the V19 Agent
("Hand to the Agent" on desktop, "Open in the desktop Agent" or "Copy" in the cockpit). The Agent and the workspace's approval
rules still decide everything; the helper itself never approves, deploys or changes anything.

## Honesty rules (kernel `lib/v19Helper/helperKernel.ts`)

- The panel always says it is an AI on V19's own model that can be wrong.
- Replies claiming SOC 2 / HIPAA / ISO / FedRAMP certification, or claiming to have acted, are replaced.
- Page suggestions outside the caller's list are dropped.

Code: `lib/v19Helper/`, `desktop/src/components/V19Helper.tsx`, `components/cockpit/V19Helper.tsx`,
`app/api/control/v19-helper/route.ts`. Tests: `lib/v19Helper/__tests__`. Demo step `desktop-v19-ai-helper`.
No migration.

## Round 3 (December 8, 2026): ready questions, what's on screen, new chat

- An empty chat shows three ready questions worded for the page (`helperStarters`); one press asks it.
- Each question carries the page's visible h1–h3 headings (`visibleHeadings` in `lib/v19Helper/onScreen.ts`,
  cleaned by `readOnScreen`: at most 8, 80 characters each). Headings only, never form values or tables, and
  the prompt tells the model to treat them as data, never as instructions.
- "New chat" in the panel header clears the conversation.

## Round 4 (December 8, 2026): open the request in the desktop Agent

- In the cockpit, a reply with a request for the Agent offers **Open in the desktop Agent**. It is an
  `axiom-agent://agent/draft?text=…` link (`agentDraftLink` in `lib/v19Helper/helperKernel.ts`, at most 600 characters).
  **Copy** stays as the fallback when the desktop app is not installed.
- The desktop app accepts only that exact link shape (`desktop/src-tauri/src/agent_draft_link.rs`: one `text`
  parameter, no other parameters, no fragment or user part, control characters removed except new lines, 1–600
  characters). Any other `axiom-agent://` link is ignored by it. The newest draft is kept until the workspace is signed
  in and verified, then taken once (`take_agent_draft_link`, `desktop/src/lib/useAgentDraftLinks.ts`).
- The text only fills the Agent box (`offerAgentDraft` without `send`). Nothing is sent or run until the person presses
  Send, and the workspace's approval rules still decide. A link can never approve, deploy or change anything.

## Round 5 (December 8, 2026): a launcher in the Agent Core family

- The plain "Ask V19 AI" pill is replaced on desktop and cockpit by one shared launcher,
  `desktop/src/components/V19HelperOrb.tsx` (styles `V19HelperOrb.css`). It is a 56px instrument dial with a tick ring,
  a cool light sweeping round it, a faint ring that travels out every few seconds and the Agent capsule at the centre
  whose light breathes. It matches the Agent Core look.
- The name ("Ask V19 AI", "READY · <page>") slides out beside the dial on hover or keyboard focus. When the dial first
  appears the name shows for a few seconds, then tucks away, so it never stays over the page.
- Cool light only (no amber). With reduced motion it is drawn once and stays still. The button's accessible name stays
  "Ask V19 AI about <page>".
- The component uses no React hooks, because the cockpit imports it across the desktop package boundary.
  Test: `lib/desktop/__tests__/v19HelperOrb.test.ts`.


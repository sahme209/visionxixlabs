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
("Hand to the Agent" on desktop, "Copy for the Agent" in the cockpit). The Agent and the workspace's approval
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

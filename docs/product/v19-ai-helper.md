# V19 AI helper on every screen — December 8, 2026

A small launcher, the V19 AI dial with the Agent capsule, sits in the top bar of every desktop screen (except the
Settings window) and every cockpit page, beside search. It opens a side panel that knows which page you are on and is
docked beside the page, so it never covers the page's own buttons.

## Which model, and what it costs

It runs on V19's own model (`v19-ai`, the fine-tuned Qwen3.5 4B published as `visionxixlabs19/v19-ai-4b-gguf`).
It never calls a paid third-party AI service.

- **Desktop:** the local `v19-ai` slot through Ollama on 127.0.0.1 (`local_model_chat`). $0, nothing leaves the
  device. Until that is set up, the same questions go to `POST /api/desktop/v19-helper` (desktop session, the cockpit's
  $0 server path: V19's own model on V19's server, else the docs), so the helper answers on first open.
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

## Round 6 (December 8, 2026): never in the way, useful on first open

Found in real use on a Mac: the floating launcher at the bottom right covered Merge and other buttons, and on a new
install the helper only asked for an Ollama setup.

- **Placement.** The launcher (`V19HelperOrb`) is now a compact control in the top bar, beside search: a 26px dial
  and the name "V19 AI" (dial only on narrow windows). Desktop `TopBar` and cockpit `CockpitShell` place it; App and
  CockpitShell hold the open state. It never floats over a page. It is a toggle (`aria-expanded`, `aria-controls`).
- **Docked panel.** While the panel is open it starts just under the top bar and, on windows 960px and wider, the
  page steps aside by the panel's width (`v19HelperDock.ts` sets `data-v19-helper-open` and `--v19-helper-top`;
  CSS in `V19Helper.css`). Narrow windows keep the overlay. Escape or × closes it and focus returns to the launcher.
- **Works out of the box.** On the desktop, without V19 AI on the device the helper answers through
  `POST /api/desktop/v19-helper` (`answerDesktopHelper` in `lib/v19Helper/helperServer.ts`, desktop session with
  `release_gate:read`, 20 questions a minute, same `$0` rule: V19's own server model or the docs, labelled "From the
  docs"). Desktop page ids are shared in `lib/v19Helper/desktopHelperPages.ts`; only those pages can be offered.
- **One-click setup.** When Ollama runs but the model is missing, "Download V19 AI (2.7 GB)" calls the native
  `local_model_install`: it asks the loopback Ollama server to pull only V19's own model
  (`hf.co/visionxixlabs19/v19-ai-4b-gguf:Q4_K_M`, kept equal to `V19_AI_SLOT_DEFAULT.baseModel` by a test) and copy it
  to `v19-ai`. Without Ollama the panel offers "Get Ollama" (ollama.com) and "Check again". The person keeps asking
  meanwhile. Once the device model is ready, questions stay on the device.
- Tests: `lib/desktop/__tests__/v19HelperOrb.test.ts` (top-bar placement, no floating, dock, install constant),
  `lib/v19Helper/__tests__/helperServer.test.ts` (desktop answers on first open, desktop pages only).

## Round 7 (December 8, 2026): answers the question, in its own words

The desktop 0.1.43 re-test found the helper pasting docs text back instead of answering. When no model was
reachable it showed the whole best-matching docs entry (up to 1,500 characters), often about something next to
the question. Now:

- **V19's own model is grounded in the docs.** `docsExcerpts` (`lib/v19Helper/docsAnswer.ts`) ranks whole docs
  entries with the support assistant's own ranking, then keeps each entry's opening sentence plus the sentences
  that carry the question's words (long sentences cut to their first clause; at most three excerpts, never
  release notes from `/docs/whats-new`). The prompt gives them under "From the V19 docs" and tells the model to
  answer directly in its own words and never paste them back. This applies to the server model (`V19_AI_URL`)
  and to V19 AI on the device: the desktop first asks `POST /api/desktop/v19-helper` with `mode: "docs"` for the
  excerpts (best-effort; without them it still answers).
- **Without a model it still answers the question.** `composeDocsAnswer` uses, in order: a plain-words answer for
  the common questions (`lib/v19Helper/helperIntents.ts`: who are you, what to set up first, getting something
  approved and shipped, rolling back, inviting a teammate, the audit log, platforms, connecting GitHub,
  environments, what the Agent is, what needs my attention), each written for the surface the person is on,
  checked against its linked docs page and offering to open that page; for "What can I do here?" what the page is
  for (desktop and cockpit pages now carry a purpose sentence); otherwise the best docs entry cut to those
  sentences (at most 480 characters). When the docs don't cover the question it says so plainly instead of
  answering something else. It is still labelled "From the docs", and only the docs it used are listed.
- A pasted secret gets the support assistant's fixed answer and never reaches any model.

Keep each plain-words answer true to its `href` page; change it when the screen or the page changes. Tests:
`lib/v19Helper/__tests__/docsAnswer.test.ts` asks the real questions from the re-test, every starter question on
every desktop page, and holds the answers short, on topic and never a pasted docs entry.

## Round 8 (December 9, 2026): it talks like someone taking care of it

Samir: "You feel like there is someone there who's actually gonna take care of it." The helper still says it is an
AI (header badge, notice, "who are you", the hello reply), but it no longer reads like a manual. Rules live in
`lib/v19Helper/helperVoice.ts` (pure):

- **Acknowledge, answer, next step.** `warmAnswer` puts a short acknowledgement first (sorry when the person is
  stuck, "Sure, here's how" for a how-to, "Here's where to find it"), then the answer, then the one next step it can
  take: "I can open Deployments for you now", the Agent, or "Tell me how it goes". `readFeeling` reads which.
- **Hello and thank you** get a person's reply (`smallTalkReply`), with no lookup.
- **Asked to do something** ("Can you deploy main to staging?"): instead of the public site's refusal it says it can't
  do it itself, writes the request up for the Agent (`handOffReply`, `agentTaskFor`) and says the Agent asks for
  approval where required. Questions about the workspace's own records are handed to the Agent the same way.
- **Doesn't know:** "I'm not sure about that one, and I'd rather not guess", then asks for more (`notSureReply`).
- **Follow-through.** After Open <page>, Hand to the Agent, Open in the desktop Agent or Copy, the panel says what it
  just did (`afterOpening`, `afterHandingToAgent`): "Done, you're on Settings now…". It only says "Done" for what the
  panel itself did; it never claims an approval, a deploy or any change.
- **Checks it's sorted.** Under the latest real answer: "Did that sort it?" Yes, thanks / Not yet (`wantsCheckIn`; not
  after hello, thanks, "not sure" or an Agent hand-off). Not yet says sorry, asks what happened, and offers the Agent
  for the original ask (`notSortedReply`).
- V19's own model gets the same instruction in its prompt (`buildHelperPrompt`).

Tests: `lib/v19Helper/__tests__/helperVoice.test.ts`.

## Everyday questions (December 12, 2026)

- Curated plain-words answers (`helperIntents.ts`) for password reset, two-step, deleting a workspace or account,
  cancelling a plan, SSO, V19 Secrets, V19 Flags, runners, custom domains, your own AI key, desktop updates, deploy
  slots, API keys, the Agent gateway, Insights, hosting an app, who approves and a failed deploy. A cockpit-only
  feature asked on the desktop says "That's in the cockpit in your browser"; in the cockpit it opens the page.
- A docs passage is used only when it covers at least 60% of the question's weight (`MIN_COVERAGE`), else the helper
  says it's not sure. Sentences that look like code are never quoted (`CODE_LIKE`). "Explain this page" uses the page.
- V19 Support (`docsAnswer` in `lib/supportAgent/tools.server.ts`) answers through `supportDocsAnswer`: the same
  intents, else one short passage (≤480 characters), never a whole docs entry.

Tests: `lib/v19Helper/__tests__/everydayAnswers.test.ts`.

## Round 3 answers (December 12, 2026)

Plain-words answers for: what Reach is (`reach`), which models the Agent can use (`agent_models`), where to see what the Agent did (`agent_activity`), the app feeling slow (`app_slow`, points to `/status` first), connecting Jira or ServiceNow (`jira`) and connecting AWS (`aws`, role ARN, never a stored key). Each stays true to the docs page it links.

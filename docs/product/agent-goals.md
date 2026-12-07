# Agent goals: keep working in the background

A person can ask the V19 Agent to keep working toward a goal after the chat ends, the way a long coding
session keeps going on its own: "get the failing tests on this branch green and open a pull request", "finish
this refactor while I'm away and email me". The Agent then works in the background, checks its own work, picks
up where it stopped, and reports back.

## What it is

A goal is a piece of work with a title, a description of what done means, an optional repository and a time
limit (2 hours by default, 8 at most). It runs in **legs**: short Agent runs of at most 6 steps, started by a
cron every 5 minutes (`/api/cron/agent-goals`), each in Build mode as the person who started the goal, in the
goal's own conversation ("Goal: ..."). Between legs the Agent keeps two things, stored on the goal:

- its to-do list (the same `update_plan` list a chat shows), and
- a hand-off note it writes at the end of each leg: what is finished, what is in progress (branch, sandbox run
  ids), what to do next.

Each leg ends with one of three lines, which decide what happens next:

- `GOAL DONE:` what was achieved and the evidence. The goal ends and the person is emailed.
- `GOAL BLOCKED:` what it needs. The goal waits for the person and they are emailed.
- `GOAL CONTINUE:` the hand-off note. The next leg runs about a minute later (in practice at the next cron run).

Three Agent tools:

- `start_agent_goal { title, goal, repositoryFullName?, hours? }`
- `list_agent_goals {}`
- `manage_agent_goal { goalId, action: "stop" | "resume", note? }`

## What a goal may and may not do

A goal has the Agent's read tools, web research, the sandbox tools (when those are switched on) and Build mode's
branch work, and nothing else:

- It may create its own `v19/` branch, commit to it and open a pull request from it. This is the same rule Build
  mode uses in a chat (`classifyDevSandboxWrite`), checked a second time by the goal's own write executor
  (`goalMayRunWrite`).
- It never merges and never deploys. Those steps ask a person to approve the exact commit, and no person is
  present, so the goal stops and hands the step to the person ("open a Build mode chat and ask the Agent to
  merge it").
- A commit to a CI/CD file, a write outside its own branches, or any other change becomes a proposal in the
  goal's conversation. The goal waits until the person approves or declines it and resumes the goal.
- It cannot start or change goals or routines, save memories or start helper agents.
- A sandbox run it starts is still only a sandbox run: it never counts as the repository's tests.

The Agent is told to check its work with a sandbox run or the repository's checks before it says a goal is done,
and to say exactly what is unverified when it could not. V19 does not prove that claim for it: read the
evidence in the goal's conversation and on the pull request before merging.

## What has to be switched on

1. An owner or admin switched on **Let the Agent keep working in the background** (cockpit → AI agents, in the
   Agent identity card). It is off by default (`WorkspaceAgentIdentity.backgroundGoals`). While it is off the
   goal tools are not offered to the Agent at all.
2. Build mode's switch is on, and the chat is in Build mode, when the goal is started.
3. The person's role may write to repositories.

All three, plus membership and the Agent's own on/off switch, are read again before **every** leg. If one is no
longer true the goal does not run that leg: it waits for the person (or ends, if they left the workspace) and
they are emailed why.

## Limits

- One open goal per person and three per workspace (an open goal is working or waiting for the person).
- 2 hours by default, 8 at most, and at most 40 legs. Out of time or legs ends the goal with where it got to.
- Three failed legs in a row end the goal as failed. Not enough AI credit for the next step, the monthly AI limit,
  an overdue invoice, or AI being switched off makes the goal wait for a person instead of retrying. For the
  three money reasons the email says how to go on, and the goal's row in Agent → Details → Goals offers credit
  in place (a pack with its dollar price, paid on Stripe's page in the browser) and then "Keep going" from the
  same to-do list. Nothing is charged while it waits.
- Only the person who started a goal can resume it (it works with their access). They, or a workspace owner or
  admin, can stop it. A stopped goal's running leg cannot restart it.
- Each leg is an ordinary Agent request and uses AI credits (or the workspace's own key) like one.

## What is recorded

Every leg is a pair of turns in the goal's conversation. Every tool call and every write is in the Agent action
history, and writes carry `background: true` in the audit log (`agent.dev_write_executed`). Goal events:
`agent.goal_started`, `agent.goal_leg_ran`, `agent.goal_leg_failed`, `agent.goal_done`,
`agent.goal_waiting_person`, `agent.goal_out_of_time`, `agent.goal_failed`, `agent.goal_stopped`,
`agent.goal_resumed`.

## Goals in the desktop app

A person's own open goal also shows as one line just above the Agent composer, so it is seen where they
already type: "Needs you" with the goal's title and the Agent's question when it waits for them, or "Working in the
background" with steps done and time left. From any other chat the line has one button that opens the goal's chat;
in the goal's own chat it has the answer box and "Keep going" (the same resume as the panel, refused while the
switch is off). It shows nothing when goals are off, when none of the person's goals is open, and for other people's
goals. The Goals list puts goals that need a person first, then goals at work, then finished ones.

Agent → Details → Goals (or type `/goals`, or say "show my goals") lists the person's goals; owners and admins see
every goal in the workspace. Each row shows the status (Working, Needs you, Says it is done, Stopped, Ran out of
time, Failed), the number of legs, the time left, a bar with one segment per to-do step, the to-do list itself and
the last thing the Agent said. A button opens the goal's conversation and Stop ends an open goal. When a goal the
person started is waiting, stopped, out of time or failed, an answer box with "Keep going" sets it going again;
nobody else is offered that. The list refreshes every minute while a goal is open. When an admin has background
goals switched off the panel says so and who can turn them on; Stop still works, "Keep going" is refused
(`goals_switched_off`). Routes `GET /api/desktop/agent/goals` and `PATCH /api/desktop/agent/goals/[id]`
(`stop`, `resume` with an optional note), a desktop session only. "Says it is done" is the Agent's own claim.

## A cheaper model for background work

Background goals take many small steps, so an owner or admin can pick a faster, cheaper model for them: cockpit
AI agents → "Model for background work", beside the goals switch. The choices are only the gateway models the
workspace already approved under Models; "Same as the Agent" is the default. The server refuses a model that is
not on the approved list (`background_model_not_approved`), and the choice never adds a model to that list.
Before every leg V19 reads the choice again (`backgroundLegModel` in `goalRunnerServer.ts`, rule `goalLegModel`
in `goals.ts`): if the model is no longer approved, the model policy cannot be read or the installation is
offline, the leg runs on the Agent's own model instead of failing, and the governed call checks the model once
more when it is sent. A workspace on its own Anthropic key keeps using that key when the chosen model is an
Anthropic one. The setting is `WorkspaceAgentIdentity.backgroundModel` (null means same as the Agent), saved
with the Agent identity and written to the audit log. It applies to background goal legs only: live chats and
routines keep the Agent's model. V19 does not pick the model per step; one model runs the whole leg.

## What a goal has used

Each goal row in the desktop panel has one quiet line such as "14 model calls · 182k tokens · on claude-haiku-4.5":
the model calls its legs have made so far, the input and output tokens the model provider reported for those
calls, and the background model the last leg asked for (no model is named when the leg ran on the Agent's own
model). The line appears after the first model call. These are usage counts, not a price: credits are settled
per call by the governed AI call and shown in the cockpit under Usage and billing. A call whose provider
reported no token count adds a call and no tokens, so the token figure is "at least", never an estimate. The
counts are added after every leg whatever its ending (`goalLegUsage` in `goals.ts`, `addUsage` in
`goalRunner.ts`), and a failed count never changes what the leg did. Columns `AgentGoal.modelCalls`,
`inputTokens`, `outputTokens`, `lastModel` (migration `20261207180000_agent_goal_usage`). `list_agent_goals`
returns the same counts, so the Agent can answer "what has my goal used?".

## What is not there yet

- This has only been run in tests. Do not claim a real background goal has completed until one has been seen.

## Where it lives

Pure rules `lib/axiom/agentRuntime/goals.ts`; tools and storage `goalStore.ts`; the runner `goalRunner.ts` with
its production wiring `goalRunnerServer.ts`; the gate in `decisionLoop.ts` (`goalRun`, `GOAL_START_TOOL`); the
cron route `app/api/cron/agent-goals/route.ts`; table `AgentGoal`; migration `20261207150000_agent_goals`.
Tests: `lib/axiom/agentRuntime/__tests__/goals.test.ts`, `goalStore.test.ts`, `goalRunner.test.ts`, and the
"background goals" block in `decisionLoop.test.ts`.

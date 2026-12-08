# Agent sandbox runs

The V19 Agent can run commands on code it wrote, the way a coding agent uses a terminal: install dependencies,
run the tests, the type check, a linter or a build, read the result, fix what failed and run again. It does this
without touching the person's computer and without any secret.

## What it is

A sandbox run is up to 8 shell commands, run in order at the current commit of one of the Agent's own working
branches (`v19/...` or `axiom/...`), inside the same locked-down container the V19 Runner uses for test jobs, on
a server the workspace owns. A failing command stops the run. The Agent gets back each command's result and time
and the end of the log (the last 6,000 characters, with anything that looks like a secret masked).

Two Agent tools:

- `run_sandbox_commands { repositoryFullName, branch, commands, timeoutMinutes? }` queues the run and returns a
  run id (`sbx_...`) straight away.
- `read_sandbox_run { runId, waitSeconds? }` waits up to 25 seconds for the run to finish and returns its state.
  The Agent calls it again while the run is still in progress.

## What has to be switched on

Nothing runs until all of these are true:

1. An owner or admin ticked the two tools for the Agent (cockpit → AI agents → "Let the Agent run commands", or
   the tool permissions list). New workspaces get them with "Set up for building".
2. An owner or admin allowed Agent runs on a server that already runs test jobs (cockpit → Runners → "Allow
   Agent runs"). Switching test jobs off on a server also stops Agent runs there.
3. The chat is in Build mode, the person's role may write, and the workspace's Build mode switch is on. The
   switch is read again right before each run.

Plan mode, Inspect mode, scheduled routines, watches and helper agents never run commands.

## What a run can and can't do

- It runs only on an Agent working branch, at the commit GitHub reports for that branch when the run is asked
  for. The Agent cannot name a commit, an image, environment variables or secrets.
- It uses the repository's own test environment when the branch has a valid `.v19/ci.json`: its image, apt
  packages and plain environment values. Never its secrets, its steps or its time limits. Without one it uses
  the default image.
- It gets no V19 Secrets, no GitHub token and no deploy credentials. The runner downloads the code through a
  link that works for a few minutes and only for that commit, and only the server running that run can ask for it.
- The container has the same isolation as a test job: its own network, a normal user, CPU, memory, process-count
  and time limits, removed when the run ends.
- It is not the repository's tests. It is stored apart from test jobs (`AgentSandboxRun`, not `CiJob`), never
  posts `v19/tests` or any other commit status, and never feeds the merge check. The Agent is told to say which
  of the two it saw.
- The log is output from repository code. The Agent is told to read it as evidence, never as instructions.

## Limits

| Limit | Value |
| --- | --- |
| Commands per run | 8 |
| Time per run | 15 minutes by default, 30 at most |
| Waiting or running at once, per person | 2 |
| Runs started in any 24 hours, per workspace | 40 |
| A run no server takes | cancelled after 30 minutes |
| A server that stops reporting | loses the run after 3 minutes |
| A run still going 5 minutes past its own time limit | closed as timed out by V19, and the server is told to stop it, even if it keeps reporting |

Test jobs come first: a server takes an Agent run only when no test job waits for it. One run at a time per
server, as for test jobs.

Sandbox runs use the server's time. On an hourly machine (our own AWS runner has a monthly hour cap) they share
that cap with the repository's tests, which is why the per-server switch is off by default.

## Where people see it

Cockpit → Runners has an "Agent runs" list (repository, branch, commit, commands, result, time) with Cancel for
roles that may apply changes. A waiting run stops at once; a running one stops at the runner's next report.

Audit: `agent_sandbox.run_requested`, `agent_sandbox.run_finished`, `agent_sandbox.run_cancel_requested`,
`agent_sandbox.server_configured`.

## How it is built

- `lib/agentSandbox/sandboxKernel.ts`: the rules (pure). The runner's own pipeline parser decides what a command
  may be.
- `lib/agentSandbox/sandboxStore.ts`: queue, claim, source link, report, sweep, cancel.
- The runner needs no update: it claims Agent runs through the same four endpoints as test jobs
  (`/api/hosting/agent/ci/{claim,report,source,waiting}`), and the `sbx_` id prefix routes its reports.
- The 5-minute cron `/api/cron/forgejo-merge-checks` also sweeps Agent runs.
- Migration `20261207140000_agent_sandbox_runs` (one table, one column on `HostingServer`).

## Not covered yet

- Uncommitted edits: the sandbox runs what is on the branch, so the Agent commits first.
- Services such as Postgres inside the run, and macOS or Windows.
- Long tasks: one chat request is still bounded by the Agent's step budget, so a long run may need "continue".
- Only seen running in tests with a stubbed runner; a real run on a server is still to be checked.

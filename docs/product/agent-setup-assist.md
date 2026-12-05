# Let the Agent set this up

Setup forms in the cockpit and desktop app carry one quiet line at the top: **Let the Agent set this up · price per use**. The person says what they want in plain words; the V19 Agent proposes the form's values; the person checks them and presses **Fill the form**; the form's own button still saves.

## Forms (round 1)

| Task id | Form | Where |
| --- | --- | --- |
| `hosting_new_app` | Hosting → New app (repository, build, port, health path, environments, server, domains, previews) | cockpit |
| `hosting_add_server` | Hosting → Add server (name, plus how to run the install command on the named provider) | cockpit |
| `code_connect_server` | V19 Code → Connect server (address; explains where to create the token) | cockpit |
| `branch_deploy_rule` | Branch deploy rules (repository, branch, environment, required evidence, promotion, checks) | cockpit |
| `deployment_freeze` | Deployment freeze (scope, start, duration, reason) | cockpit |
| `privileged_access_request` | Ask for elevated access (role, minutes, reason, ticket) | cockpit and desktop |

Deployment checks keep their earlier "describe it" drafter on the same governed AI path.

## Rules

- **The form decides.** The Agent only fills values; nothing changes until the person presses the form's own save. Permissions, production rules and the form's audit entry apply unchanged.
- **Only real choices.** Selects take values only from what the form already loaded (the workspace's repositories, environments, servers, roles). Everything is revalidated (`lib/setupAssist/setupAssist.ts`); invalid values are dropped and listed as "Left for you".
- **No secrets.** Secret fields are never filled or sent to the model. Secret-shaped strings are dropped from any field and from the steps. The Agent explains where to get the key instead.
- **Untrusted request.** The request is fenced as data in the prompt and capped at 1,000 characters.
- **Price up front.** One use is one governed AI call (`resolveGovernedAiCall`): workspace AI opt-in, provider policy and credit admission, all fail closed. The line shows "free, N left" (starter actions), "on your AI key" (BYOK) or "about N¢" (AI credits, rounded up, `setupAssistCostCents`). No new billing path, subscription or switch.
- **Never blocking.** When AI is off the line is hidden and the form works as before. When credits run out it says so and links to Add credits.
- **Audited.** `AuditEvent` kinds `setup_assist.proposed`, `setup_assist.used`, `setup_assist.discarded`, subject kind `setup_assist`, with task and field names only (no request text or values).

## Code

- Kernel: `lib/setupAssist/setupAssistTasks.ts` (forms), `lib/setupAssist/setupAssist.ts` (prompt, validation, price).
- IO: `lib/setupAssist/setupAssistHttp.ts`, routes `/api/control/setup-assist` (cockpit session) and `/api/desktop/setup-assist` (desktop session).
- UI: `components/cockpit/SetupAssist.tsx` (+ `setupAssist.css`), `desktop/src/components/SetupAssist.tsx`.

To add a form: add a task to `SETUP_TASKS`, put `<SetupAssist task=… options=… onApply=…/>` inside the form, map the values onto its state, and update this page and the `first_time_workspace_setup` demo step.

## Next

More forms (hosting app settings, environments, integrations, runbooks, desktop Settings), then actions beyond forms, then the Agent's schedule and watch tools (owned by the Agent engine thread) behind the same entry point.

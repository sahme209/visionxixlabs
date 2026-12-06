# Let the Agent set this up

Setup forms in the cockpit and desktop app carry one quiet line at the top: **Let the Agent set this up · price per use**. The person says what they want in plain words; the V19 Agent proposes the form's values; the person checks them and presses **Fill the form**; the form's own button still saves.

## Forms

| Task id | Form | Where |
| --- | --- | --- |
| `hosting_new_app` | Hosting → New app (repository, build, port, health path, environments, server, domains, previews) | cockpit |
| `hosting_add_server` | Hosting → Add server (name, plus how to run the install command on the named provider) | cockpit |
| `code_connect_server` | V19 Code → Connect server (address; explains where to create the token) | cockpit |
| `branch_deploy_rule` | Branch deploy rules (repository, branch, environment, required evidence, promotion, checks) | cockpit |
| `deployment_freeze` | Deployment freeze (scope, start, duration, reason) | cockpit |
| `privileged_access_request` | Ask for elevated access (role, minutes, reason, ticket) | cockpit and desktop |
| `hosting_scale` | Hosting app → Scaling (environment, copies, CPU and memory per copy) | cockpit |
| `hosting_jobs` | Hosting app → Jobs (name, cron schedule in UTC, command; added to existing jobs, same name replaces) | cockpit |
| `hosting_alerts` | Hosting app → Settings → Alerts (rules, thresholds, environments, email; explains Slack and webhook addresses) | cockpit |
| `hosting_routing` | Hosting app → Settings → Routing and protection (redirects, headers, firewall addresses, what the password covers; added to existing) | cockpit |
| `hosting_variables` | Hosting app → Environment → App variables (plain values only, per environment or all; added to existing) | cockpit |
| `hosting_log_drain` | Hosting app → Settings → Log drain (address without a key in it, which logs) | cockpit |
| `webhook_endpoint` | Webhooks → Add a webhook (name, address, events from the catalog) | cockpit |
| `evidence_schedule` | Evidence schedules (name, framework, how often, bucket stream) | cockpit and desktop |
| `runbook` | Runbooks → New runbook (title, key, when, steps with approvals, optional workflow) | cockpit |
| `member_invite` | Members → Invite a teammate (an email the person typed, a role from the list; never owner) | cockpit |
| `ci_pipeline` | Runners → Test steps (image, Debian packages, steps with commands and limits; added to existing steps, same name replaces; saving opens a pull request) | cockpit |
| `environment_variable` | Variables → Add a variable (name, value, scope, description), and desktop Settings → Environments → Configuration | cockpit and desktop |

Deployment checks keep their earlier "describe it" drafter on the same governed AI path.

## Rules

- **The form decides.** The Agent only fills values; nothing changes until the person presses the form's own save. Permissions, production rules and the form's audit entry apply unchanged.
- **Only real choices.** Selects take values only from what the form already loaded (the workspace's repositories, environments, servers, roles). Everything is revalidated (`lib/setupAssist/setupAssist.ts`); invalid values are dropped and listed as "Left for you".
- **No secrets.** Secret fields are never filled or sent to the model. Secret-shaped strings are dropped from any field, list item, row and step, and addresses with a key, token or signature in the query string are refused. The Agent explains where to get the key instead.
- **Addresses come from you.** An email address is filled only if it appears word for word in what you typed; the Agent never guesses or completes one.
- **Credentials stay references.** A value whose name looks like a credential (password, token, secret, API key) is filled only as a `secret://` reference; the Agent says where to save the secret itself.
- **Lists add, never remove.** Forms with lists (jobs, redirects, headers, firewall addresses, variables, test steps) get the Agent's rows added to what is there; a row with the same name replaces the old one. Nothing is deleted by the Agent.
- **Untrusted request.** The request is fenced as data in the prompt and capped at 1,000 characters.
- **Price up front.** One use is one governed AI call (`resolveGovernedAiCall`): workspace AI opt-in, provider policy and credit admission, all fail closed. The line shows "free, N left" (starter actions), "on your AI key" (BYOK) or "about N¢" (AI credits, rounded up, `setupAssistCostCents`). Forms that need a longer answer (runbooks, routing, variables, jobs, webhooks, test steps) declare a larger token budget in their task, so their shown price covers it. No new billing path, subscription or switch.
- **Never blocking.** When AI is off the line is hidden and the form works as before. When credits run out it says so and links to Add credits.
- **Audited.** `AuditEvent` kinds `setup_assist.proposed`, `setup_assist.used`, `setup_assist.discarded`, subject kind `setup_assist`, with task and field names only (no request text or values).

## Code

- Kernel: `lib/setupAssist/setupAssistTasks.ts` (forms), `lib/setupAssist/setupAssist.ts` (prompt, validation, price).
- IO: `lib/setupAssist/setupAssistHttp.ts`, routes `/api/control/setup-assist` (cockpit session) and `/api/desktop/setup-assist` (desktop session).
- UI: `components/cockpit/SetupAssist.tsx` (+ `setupAssist.css`), `desktop/src/components/SetupAssist.tsx`.

Field kinds: text, url, number (whole, or two decimals with `decimal`), boolean, select, multiselect, datetime, secret, list (strings, each checked) and rows (objects with `columns`; a dynamic column takes its choices from `options["<field>.<column>"]`).

To add a form: add a task to `SETUP_TASKS`, put `<SetupAssist task=… options=… onApply=…/>` inside the form, map the values onto its state, and update this page and the `first_time_workspace_setup` demo step.

## Next

Environments, integrations and desktop Settings, then actions beyond forms, then the Agent's schedule and watch tools (owned by the Agent engine thread) behind the same entry point.

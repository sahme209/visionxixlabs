# Agent hand-offs — "approve it for me once it's ready"

December 8, 2026. Samir: "there should be a way for me to tell the agent, whenever this gets deployed, approve it for me… with all the checks and balances."

## What it does

An approver hands one deploy approval (or, for a few days, the deploys to one environment) to the V19 Agent. The Agent approves **as that person** once six conditions all hold, and hands it back otherwise.

| Condition | Met when | Not known means |
|---|---|---|
| Still allowed to approve | role / approver group re-checked by `decideDeployApproval` | wait |
| Blocking checks passed | `summarizeCommitChecks` for the exact commit | wait |
| Production guard clear | `guardReport` (not applicable when the env isn't guarded) | wait |
| Watch healthy | `readWatchSignals` | wait |
| Inside the change window | `evaluateChangeWindow` | wait |
| No new risk since you looked | Reach snapshot vs now (request hand-off); limits (standing hand-off) | wait |

New risk (a new failed release, a new incident, a different live commit, new customer data labels or secrets, rollback now needs a plan, a bigger diff, a change review in Reach that got worse or could not run) **hands back** with the reason, by email. The Agent never rejects. A standing hand-off never covers a change that one of Reach's reviews (Kubernetes, dependencies, workflows, Dockerfiles, Terraform) says the policy stops, whatever its limits.

## Separation of duties

- An Agent approval counts as the grantor's own approval, never a second person.
- The grantor's own request can't be handed over (checked at grant time and in the approval transaction); `independenceRefusal` ("wrote the change") is re-run on every attempt.
- Deploy requests only: no merges, no emergency bypasses, no `change:` requests.
- On rules needing 2+ approvers the Agent fills at most `required − 1` places (`roomForHandoffApproval`), so one live person always decides.
- Off by default (`WorkspaceAgentIdentity.approvalHandoffs`, cockpit Governance → Agent hand-offs, owners/admins). An environment tagged `approvals:fresh-tap` ("Live decision every time") refuses hand-offs and ends active ones.
- Not used for V19's own production releases or PR approvals.

## Records

Approval entry `{ byAgent: true, handoffId, conditions }`; audit `deploy_approval.approved_by_agent` ("approved by the V19 Agent on behalf of …"), `approval_handoff.granted|revoked|expired|handed_back|left_for_a_person|switched_on|switched_off|fresh_tap_required|fresh_tap_removed`. Security alerts: `approval_handoffs_on`, `fresh_tap_removed`. Release evidence pack timeline + `approvals.csv` ("V19 Agent on behalf of …"); change report / Auditor Room approver cell `V19-Agent-for:<email>`.

## Limits

Standing hand-offs: 1–7 days, 1–20 approvals, file limit 1–500 (default 30), migrations off unless allowed. Cron `/api/cron/approval-handoffs` every 5 minutes (`V19_APPROVAL_HANDOFFS=off` stops it), plus an immediate check at grant time. Up to 200 hand-offs per run, 10 waiting requests per standing hand-off. Hand-offs are checked least recently checked first, each on its own (one failing never stops the rest); a run stops starting checks after 240 seconds and reports the rest as `deferred`, which go first next run. While switched off the run answers idle (`ran: false`), so the Engine page shows it as Idle.

## Compared with others (researched December 8, 2026)

- **GitHub environments**: required reviewers or custom protection-rule apps; no "approve for me when these hold" for a named reviewer, and a bot approval is not tied to a person.
- **Harness**: approval steps with auto-approve after a timeout or on a schedule; the condition is time, not the release's live health, and it is not recorded as a named person's delegated decision.
- **Octopus**: manual interventions; "auto-approve" means removing the step or scripting the API with a service account.
- **ServiceNow**: standard (pre-approved) changes by template; not per-release, no live checks at deploy time.

V19's edge: the delegation is personal, conditional on live signals (checks, guard, Watch, window, blast radius since you looked), hands back instead of guessing, keeps one live decider on multi-person rules, and shows up as "on behalf of" in every evidence export.

## Round 2: ask the Agent in chat

"Approve the payments deploy to production for me once it's ready" in the Agent chat. The Agent's tool `offer_approval_handoff` (`lib/approvalHandoff/handoffOffer.ts` pure, `handoffOfferServer.ts` reads) finds the waiting deploy by request id or by words naming its environment, repository, commit or requester, checks it with the same grant rules (`requestGrantRefusal`, `standingGrantRefusal`) and returns an offer, a short list of choices when several fit, or the plain refusal. It never creates a hand-off: the desktop shows the offer as a card (`desktop/src/components/ApprovalHandoffOfferCard.tsx`) with the six conditions and a reason box, and only the person's press on "Hand it to the Agent" calls the same grant route as Deployments → Approvals. "Not now" hands nothing over. A standing offer (one environment, 1–7 days, 1–20 deploys) uses the default 30-file limit and no migrations.

The tool needs no tool tick but is offered only while the workspace's Agent hand-offs switch is on (re-read before each call), never to routine, goal or helper runs. Low risk: it only reads.

## Round 3: recheck when checks finish

When GitHub reports a finished check run, check suite or commit status on a commit, V19 rechecks at once every active hand-off covering a deploy request waiting on that commit (`recheckHandoffsForCommit`, from the GitHub webhook). The checks are the same six; only the timing changes. A hand-off checked in the last 15 seconds is skipped, so a push that finishes many checks rechecks once, and the 5-minute run still catches anything missed. `V19_APPROVAL_HANDOFFS=off` stops this too.

Migration `20261209010000_approval_handoffs` must be applied to production with the deploy (without it the switch reads as off and hand-off reads fail).

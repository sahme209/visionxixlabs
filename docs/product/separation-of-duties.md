# Separation of duties: who may approve a change

_Last reviewed: December 5, 2026._

Regulated teams need more than "the requester can't approve". Auditors ask whether anyone who
**wrote** the change could have approved it. V19 enforces that on both code paths, as a rule a
workspace owner turns on.

## V19 Code (merges)

Covered in [v19-code.md](v19-code.md#merge-check): approvals from anyone who wrote or committed a
commit in the pull request don't count toward the merge check, and the signed change record lists the
writers, the approvals that counted and the ones that didn't.

## GitHub-hosted repositories (deploys)

**Setting.** On a branch deploy rule (`BranchEnvironmentPolicy.requireIndependentApprover`):
desktop Settings → Environments → Configure → **Require an approver who didn't write, commit or open
the change**; cockpit Governance → Branch deploy rules → **Approver who didn't write the change**.

**What counts as the change.** Every commit from the environment's last successful deploy of that
repository to the commit being deployed (GitHub compare), plus the author of the merged pull request
that produced the commit. On a first deploy it is the merged pull request's commits and the head
commit (just the head commit when there is no pull request). GitHub's own `web-flow` committer
(merges and edits made in GitHub's web interface) is not counted as a writer.

**Who worked on it.** A V19 approver matches a writer when their V19 email equals a commit's author or
committer email (case-insensitive), when their email is a GitHub noreply address for that login, or
when a commit in the change ties their email to the GitHub login that opened the pull request.

**Where it is checked.**

| Step | Behaviour |
|---|---|
| Approving (desktop Deployments → Approvals, cockpit Governance) | Someone who worked on the change gets `approver_wrote_change` (403) and their approval is not recorded. If GitHub can't be read the approval waits (`change_writers_unverifiable`). |
| Readiness check (preflight) | Lists `approver_wrote_change`, `change_writers_unverifiable` or `independent_approval_rule_missing` as blockers. |
| Deploy | Checked again against the approval being used; a refusal is audited (`release.gate_refused`) and sent as `deployment.blocked`. Nothing is dispatched and the approval is not spent. |

**Fails closed.**

- More than 250 commits in the change, or any GitHub read failing: the deploy is refused as
  unverifiable (503), never passed.
- The environment requires no approval: the deploy is refused with `independent_approval_rule_missing`
  until an owner sets an approval rule under Governance → Environment approvals.
- Emergency bypass deploys keep their own two-person agreement and are not affected.

**Known limit (said plainly).** Matching is by email. Someone who commits under an email V19 doesn't
know (a personal address, or a commit author field they typed themselves) is not recognised as a
writer. Pair the rule with **Require a signed commit** so GitHub verifies who made each commit, and
keep members' V19 emails the same as their commit emails. Writers V19 can't match to a member are not
shown as blockers.

## AI coding agent changes

Coding agents (GitHub Copilot's coding agent, OpenAI Codex, Cursor, Devin, Google Jules, Codegen,
Claude Code and in-house agents) now open pull requests on their own. The person who asked the agent
for the change and then approves its deploy has reviewed nothing anyone else wrote. The deploy rule
**Changes written by AI coding agents need an approver who didn't direct or write them** (desktop:
Settings → Environments → Configure; cockpit: Governance → Branch deploy rules, "AI agent changes")
closes that gap whichever vendor the agent comes from.

**How V19 tells an agent worked on a change.** From the marks agents leave on GitHub, checked across
the same change as above (every commit since the environment's last successful deploy, plus the
merged pull request):

| Mark | Examples V19 knows |
|---|---|
| Account that opened the pull request or wrote/committed a commit | `copilot-swe-agent[bot]`, `Copilot`, `cursor[bot]`, `devin-ai-integration[bot]`, `google-labs-jules[bot]`, `codegen-sh[bot]`, `claude[bot]` |
| Branch prefix of the pull request | `copilot/`, `codex/`, `cursor/`, `claude/` |
| Commit email | `…+copilot@users.noreply.github.com`, `noreply@anthropic.com` |
| Text in a commit message or the pull request description | `Co-authored-by: Copilot`, `Generated with [Claude Code]` |

Owners and admins add their own agents' accounts, branch prefixes, emails or text under Governance →
AI coding agents (`/api/control/agent-identities`, up to 200, each change audited as
`governance.agent_identity_added` / `governance.agent_identity_removed`). Removing one pauses while
Governance is enrolled, like removing a deploy rule.

**What the rule does.** When any mark appears, the deploy needs the same independent approver as the
plain rule above: approvals from people who wrote, committed or opened part of the change are refused
with a message naming the agent and where it was seen ("OpenAI Codex (branch codex/fix-login)"). A
change with no agent marks deploys under the environment's normal approval rule. The desktop deploy
panel lists the agents found, readiness explains why a separate approval is needed, and each deploy
that ran with agent work is audited as `release.agent_change_reviewed`.

**Fails closed.** If V19 can't read the whole change it can't rule out an agent's commit, so the deploy
is refused as unverifiable. An agent change on an environment that requires no approval is refused
with `independent_approval_rule_missing`.

**Known limit (said plainly).** Detection is evidence, not proof. A person can name a branch `codex/…`
(then a person simply has to approve), and an agent run under a developer's own account and email,
with its marks removed, looks human. For complete coverage use the plain independent-approver rule,
which applies to every change.

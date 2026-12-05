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

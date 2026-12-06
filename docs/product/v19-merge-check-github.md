# Review and merge GitHub pull requests in V19

Last reviewed: 2026-12-06

V19 can now run the whole review loop for repositories that live on GitHub, so nobody needs to open github.com to get a change into main. GitHub keeps storing the code and the pull request; V19 shows the change, decides whether it may merge, collects the approvals and merges it.

## Where it is

- Cockpit: **Code** (`/control/code`; the old `/control/pulls` link redirects there) lists the open pull requests of every registered GitHub repository. Open one to see its files and diff, commits, checks, reviews, the V19 merge check and the approvals it still needs.
- Desktop: **Repositories → Pull requests** shows the same list and detail, with the same actions.

## The V19 merge check

Every open pull request into a branch that a deploy rule covers gets the commit status `v19/merge-check` on its head commit. It is decided by the same rules that gate deploys (Governance → Branch deploy rules): required approvals, an approver who didn't write the change, AI coding agent changes, code owners and passing checks. V19 re-checks a pull request:

- within seconds of a GitHub webhook for the pull request, a review, a finished check suite or another status;
- right after someone approves or rejects its merge in V19;
- every five minutes, to catch anything a webhook missed.

The status is written only when the verdict changes, and V19 ignores its own status so it never loops. If V19 can't read the whole change (for example too many commits), the check fails closed.

Each status write is audited as `github.merge_check.posted`.

## Ask for approval and merge

- **Asked for you.** When the merge check finds a pull request (not a draft) that is waiting only for someone's approval, V19 puts it in the approvers' queue itself, on behalf of the pull request's author (`github:<login>`), the way GitHub asks code owners for a review. One request per environment and head commit; a new push retires the older head's pending request (status `expired`) so the queue only shows what can still merge. Audited as `github.merge_approval_requested` with `automatic: true`. Nobody is stopped from approving by having "asked"; whose approval counts is still decided by the environment's approver group and the author and commit emails.
- **Ask for approval** creates one merge approval request per environment the rule covers (subject `github:owner/repo`), valid for 7 days, audited as `github.merge_approval_requested`. Approvers decide it under Governance → Approvals; V19 re-checks the pull request straight after.
- **Merge** (owners and admins, or members with the apply permission) re-checks first and refuses when the pull request is closed, a draft, has new commits since you looked (`head_changed`) or the merge check isn't passing. The merge is pinned to the exact head commit you reviewed, so a push in between makes GitHub refuse it. Merges are audited as `github.pull_merged`.

## Right after a permission change

GitHub App tokens keep the permissions they had when they were issued, and V19 reuses a token for up to about 55 minutes. When an owner accepts a new permission (the `installation` webhook's `new_permissions_accepted`), V19 drops that installation's cached token at once. If GitHub still refuses a status write (403 or 404), V19 drops the token and tries once more with a fresh one before reporting `github_status_write_denied`. The 5-minute run logs one line per repository (`[merge-check] github`) with the pull requests checked and statuses posted, or the error.

## Make GitHub enforce it

V19 posting the status doesn't stop someone merging on github.com. To make it binding, an owner of the repository:

1. Approves the V19 GitHub App's new **Commit statuses: read and write** permission (GitHub asks each installation when the App's permissions change).
2. Adds `v19/merge-check` as a required status check in the branch protection or ruleset for main.

Do step 2 only after V19 is posting the status on that repository; otherwise every pull request is blocked. Admin bypass, if your ruleset allows it, is unchanged.

## Limits

- V19 reads the results of your existing GitHub checks. To run the tests on your own server instead, see [V19 Runner](v19-runner.md); its `v19/tests` status counts like any other test.
- Changed files are read up to 300 and commits up to 250 per pull request; beyond that the check fails closed.
- Repositories must be registered in V19 and have at least one enabled deploy rule.

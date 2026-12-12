# V19 Code — our own GitHub-class platform

Living doc. Plan (with the phase diagram): "V19 Code: our own GitHub-class platform, phased plan",
3 December 2026. Earlier reasoning: `docs/product/parity/own-code-hosting-guidance.md`.

## Decision

V19 grows its own code platform on **Forgejo** (open source, GPLv3+, run unmodified as a separate
service and reached only over its API), wrapped in V19's governance. We do not write a Git forge from
scratch. GitHub stays fully supported for customers and stays V19's main home until Samir says yes,
in writing, to moving a repository.

## Full GitHub parity, and where V19 is better

Goal (Samir, 3 Dec 2026): every GitHub feature, done better where it matters to regulated buyers.
V19's edge is one approval rule and one signed audit trail from commit to production, all runnable
inside the customer's network. Name: **V19 Code** (V19 Keel was dropped: keel.sh and Spinnaker Keel
are existing deployment tools).

| GitHub feature | V19 Code | Phase |
| --- | --- | --- |
| Repos, branches, tags, forks, LFS, web editor, blame, signed commits | Forgejo | 1–2 |
| Pull requests, review, suggested changes, CODEOWNERS, rulesets, required checks | Forgejo + V19 approval on protected merges; review, risk, AI summary and merge in Cockpit → Code | 2 |
| Orgs, teams, audit log, IP allow list, REST API, webhooks | Forgejo + V19 roles, audit and API | 2 |
| Actions, reusable workflows, artifacts, caches | Forgejo Actions (GitHub-compatible YAML), build once and deploy that digest; runs, step-by-step job logs, artifacts and Run workflow in Cockpit → Code → Actions | 3 |
| Hosted / self-hosted runners | V19 Runner (reuses the Homeport pull agent) | 3 |
| Merge queue | Build; also waits on change windows and error budgets | 4 |
| Packages and container registry | Forgejo packages; only signed, scanned artifacts promote | 4 |
| Issues, Projects, Wiki | Forgejo + V19 Tickets, boards driven by deploy state | 4 |
| Dependabot, code scanning, secret scanning and push protection, SBOM | Renovate, OSV, Semgrep, Gitleaks, Syft; findings gate deploys | 4 |
| Pages | Homeport hosting platform | 4 |
| SSO (SAML/OIDC), SCIM | Forgejo OIDC + V19 sign-in | 4 |
| Larger/GPU runners, Discussions, Gists, advisories | Build/wrap | 5 |
| Code search across repositories | V19 search over each default branch's snapshot, plus pull request and issue search (Cockpit → Code → Search) | done |
| Copilot review, chat and coding agent | V19 AI, inside the customer's network, agents behind the V19 guard | 5 |
| Codespaces | devcontainers + open-source code-server on the customer's servers | 5 |
| Environments, releases, secrets, attestations, Insights, Marketplace | Already in V19 | done |
| Sponsors | Not relevant to company code | never |
| Mac build machines, app-store signing | Stay on GitHub macOS runners (paid change needs Samir's OK) | later |

## Phases and gates

1. **Standby copy ($0, shipped first).** Forgejo on the Oracle Always Free VM pulls copies of V19's
   repos every 10 minutes. Gate to phase 2: copies stay within 1 hour of GitHub for 2 weeks.
2. **Governed merges ($0).** V19 approval required on protected Forgejo merges; monthly rebuild
   rehearsal from the copy. Gate: the rehearsal's build digest matches GitHub's.
3. **Own runners ($0 on the free VM).** Sandbox repo goes primary on Forgejo, only with Samir's yes.
   Gate: 30 days with no missed release.
4. **Full forge.** Issues linked to Tickets, signed package registry, scanners. V19 Code offered to
   customers as an add-on. Gate: Samir's yes and one paying V19 Code customer.
5. **Primary home.** Main repo moves to Forgejo; GitHub becomes the mirror.

## Phase 1 — what exists now

- `deploy/forge/`: Docker Compose kit (Forgejo, HTTPS, private by default, Actions off).
- `scripts/forge/mirror-github.mjs`: creates pull mirrors of GitHub repos; dry run unless `--apply`;
  never touches a repository that is not a mirror; never writes to GitHub.
- `scripts/forge/check-standby.mjs`: fails when a required copy is missing or older than 60 minutes.
- Cockpit: **Integrations → V19 Code (Forgejo)** (`/control/integrations/forgejo`) connects the server
  and shows **Standby copies**, each pull mirror on the
  connected server with Up to date / Behind / Stale, from `lib/integrations/forgejo/standbyCopy.ts`
  (route `GET /api/dashboard/forgejo-connection/standby-copies`, owner/admin, read-only).
- Demo: `devops_pipeline` step 16.

Not yet live: the Forgejo server itself is started once the Oracle VM from the "Move off Vercel"
work is up. Nothing in phase 1 moves code off GitHub or costs money.

## Phase 2 — merge check

V19 posts the commit status **`v19/merge-check`** on the head commit of every open pull request on
the connected Forgejo / Gitea server. Requiring that context in the server's branch protection means
a pull request can't merge into a branch that deploys to a governed environment until V19's rules
pass. The rules are the repository's deploy rules (`BranchEnvironmentPolicy`) whose branch pattern
matches the pull request's target branch, so one definition governs both merge and deploy.

Better than a plain "required reviews" setting:

- An approval only counts on the exact head commit, from someone other than the author; dismissed or
  stale approvals never count, and a reviewer's latest review wins (a later "request changes" blocks).
- **Separation of duties** (December 5, 2026): an approval also doesn't count from anyone who wrote or
  committed any commit in the pull request (commit author or committer, matched to a server login),
  so pushing a commit onto a colleague's branch and then approving it gets nothing past the check.
  GitHub only offers "the most recent pusher can't approve"; earlier pushers and commit authors still
  count there. (Deploys from GitHub-hosted repositories get the same rule per environment: see
  [separation-of-duties.md](separation-of-duties.md).) The check says *Waiting: approvals from people who wrote or committed commits in it
  don't count* and names them (`ignoredApprovals`, also in the audit detail). The same applies to
  code owners (a contributor can't approve their own file as its owner) and to approvals given in
  V19 (an approver whose email is on any commit doesn't count). V19 reads up to 250 commits
  (`GET /pulls/{n}/commits`); more, or a failed read, blocks with *couldn't read every commit*
  instead of guessing. A commit brought in by merging the target branch into the pull request also
  counts its author as a contributor (stricter, never looser).
- A change-ticket rule (CHG / INC / REQ number in the title, description or a label) is enforced
  before merge, not only at deploy time.
- Required tests use the same `requiredCheckNames` as deploys; V19's own status is never counted.

- Code owners: when a matching deploy rule has **Require CODEOWNERS enforcement and approval** ticked (desktop:
  Settings → Environments → Configure), every changed file that
  CODEOWNERS assigns needs an approval (on the head commit, not by the author) from one of its owners.
  V19 reads the first of `.forgejo/CODEOWNERS`, `.gitea/CODEOWNERS`, `CODEOWNERS`, `docs/CODEOWNERS`
  (Forgejo syntax: regular expressions, `!` for "files that don't match", every matching line adds
  owners) or `.github/CODEOWNERS` (GitHub syntax, last match wins, so a repository moved from GitHub
  keeps its file unchanged) on the **target** branch, so a pull request can't edit its own owners.
  `@org/team` owners are expanded to their members. No file: Blocked. More than 300 changed files,
  or a team V19 can't read: Blocked ("couldn't check"), never guessed. The cockpit lists the files
  still waiting for an owner.
- V19's own account (the one behind its token) never counts as a reviewer, even if it approves.
- Approve inside V19: from the merge-check results, **Ask for approval in V19** opens one approval
  request per environment the target branch feeds (`POST /api/dashboard/forgejo-connection/merge-approvals`,
  any member, same-origin). The environment's approvers (its approver group, or owners and admins)
  decide in Governance or in the desktop app's Approvals, with a written reason, exactly like a
  deploy approval. It covers the head commit only, needs at least one approver, never the asker,
  must meet the environment's current rule when the check runs, and doesn't count if an approver has
  the pull request author's email or the email on any of its commits. Stored as `DeployApprovalRequest` kind `merge` with subject
  `forgejo:owner/name`, so it can never be used as a deploy approval. It doesn't replace code owners:
  those still approve on the server, because V19 can't match a V19 person to a server login.

What it is not (yet): freeze and change-window checks at merge time (those still gate the deploy).

Pieces:

- Kernel `lib/integrations/forgejo/mergeCheck.ts` (pure; closed-union reasons, description ≤ 140 chars).
- Client `lib/integrations/forgejo/forgejoMergeCheckClient.ts`: reads open pull requests, reviews and
  the head commit's statuses; the only write is `POST /repos/{owner}/{repo}/statuses/{sha}`, and only
  when the verdict changed. Needs a token with repository write access; a read-only token gets
  "can read but can't post statuses" and nothing else changes.
- Runner `lib/integrations/forgejo/forgejoMergeCheckRun.ts`: every Forgejo repository registered in V19
  on the connected server; one audit event (`forgejo.merge_check.posted`) per posted verdict.
- Triggers: cockpit **Integrations → V19 Code → Merge check → Check now**
  (`POST /api/dashboard/forgejo-connection/merge-checks`, owner/admin, same-origin) and the cron
  `/api/cron/forgejo-merge-checks` every 5 minutes.
- Register a Forgejo repository in the desktop app: **Settings → Repositories**, provider **V19 Code
  (Forgejo / Gitea)**, with its https:// address.
- Demo: `devops_pipeline` step 17.


## Code in the cockpit (December 3, 2026)

**Cockpit → Code** (`/control/code`) is V19 Code's own product surface. It reads the workspace's
connected Forgejo / Gitea server live through V19's token (the token never reaches the browser) and
covers every repository registered in V19.

| Page | What it does |
| --- | --- |
| `/control/code` | **Needs attention** first: every open pull request across the registered repositories (up to 25, page 1 of each), each in one group: *Ready to merge* (V19's merge check and every other check passed), *Checks failing*, *Needs approval in V19* (a pending V19 merge approval on the exact head commit), *Blocked by rules*, *Going stale* (7+ days quiet), *Waiting for checks*, *Drafts*, with a one-line reason; repositories the server didn't answer for are named, not silently dropped. Then the registered repositories with description, open pull requests, default branch, last update, private and standby-copy badges, and **Board across repositories**. |
| `/control/code/board` (`?repo=owner/name` to narrow) | One issue board over every registered repository (up to 25). Each card names its repository; moving it sets the `status/…` label (or closes / reopens it) in that issue's own repository, exactly like the repository board. |
| `…/find?ref=` | **Go to file** (press `t` on a repository or file page): every path on the branch (up to 5,000, resolved to one commit first), fuzzy-matched in the browser as you type: letters in order, file-name and word-start matches first; ↑ ↓ Enter to open. |
| `…/insights` | **Insights** tab: merges in the last 30 days and per week (8 weeks), median and 90th-percentile time to merge, median time to first review by someone other than the author (over the 30 most recently updated pull requests), share of merged pull requests that had a review, size of merged changes (S/M/L/XL, same thresholds as the list), open pull requests by age with the oldest linked, top authors. Read from up to 75 closed and 50 open pull requests. |
| `/control/code/{owner}/{repo}` | Branch picker, folder listing (folders first), latest commit, rendered README, About and recent commits; links to open a pull request for the branch and to **Deploy this branch with V19 Hosting** (`/control/hosting/new?repo=&ref=`). |
| `…/blob?ref=&path=` | One file with light syntax highlighting, line links (`#L12`), copy, Markdown preview/source; binary and >512 KB files are described, not shown. **Blame** and, on a branch, **Edit** and **Delete**. |
| `…/blame?ref=&path=` | Each line with the commit that last changed it, who and when, and an age bar (newer lines brighter). Computed from the file's last 30 versions, **following renames** (up to 5): a line written before the file was moved keeps its original commit, and the page lists each rename with a link to its commit. Lines older than the versions read are marked as older, with a link to the server's full blame. |
| `…/edit?ref=&path=` (`&new=1&dir=` to add a file, `&delete=1` to delete one) | Edit a text file (or add one, **Add file** on the repository page) in the browser with a live +/− count. Change the path at the top to **rename or move** the file (in the same commit as any edit, so its history follows). **Delete** asks for confirmation and shows how many lines go. Choose **Commit straight to the branch** (not on protected branches, and only for roles that can apply changes) or **Open a pull request** on a new branch. |
| `…/pulls` | Open / closed pull requests with V19's merge check state (Can merge / Waiting / Blocked / Not checked yet), other checks, size (S–XL), labels, comments, filter, paging and **New pull request**. |
| `…/compare?base=&head=` | Open a pull request from V19: pick the target and the branch with the changes (defaults: the default branch and the most recently updated other branch), see the commits (oldest first), each commit's changes (newest 10), the risk check across every commit (a secret pushed in any commit is Critical, with a reminder to rotate it), and **what merging into the target will need** from the deploy rules. The title field shows live whether the change-ticket rule will pass. Points to the open pull request instead when one already exists. |
| `…/pulls/{n}` | **Conversation**: description, timeline of reviews (stale and V19-account reviews marked as not counting) and comments, the live merge check checklist (review, code owners, change ticket, tests), **Merge** (merge commit, squash or rebase; optional branch delete), comment box. Sidebar: deterministic risk card, AI review summary, Approval in V19 (ask, approve or reject with a reason), Checks. **Files changed**: file list, per-file unified diff with line numbers, highlighting, risk flags and code owners (amber when still waiting for them), and **line comments**: hover a line, press **+**, and the comment sits under that line; comments from earlier commits are listed under the file as outdated, and every line comment also appears in the Conversation with a link to its line. Comments on one line form a **conversation** you can reply to, resolve or reopen; resolved ones fold to "Resolved by …". **Suggest a change** puts the line in a suggestion block; the author (or anyone who can push) applies it with **Apply suggestion → Commit change**. With two or more open suggestions, **Apply suggestions together** commits the chosen ones in one commit. **Comment on a range of lines**: in the comment box set **From line** (new side, up to 100 lines); the comment shows "Lines 4–6" and **Suggest a change** drafts all of them, so one suggestion can replace several lines. **Commits**. |
| `…/issues` | Open / closed issues with labels, milestone and assignees, comment counts, filters by label, milestone and assignee, search, paging and **New issue**. Issues opened in V19 show the person's name, not V19's account. |
| `…/issues/new` | Title, description, labels from the repository's own label set, assignees and milestone. When the repository has **issue templates** (`.forgejo`, `.gitea` or `.github` `ISSUE_TEMPLATE`), V19 first asks which one, or a blank issue. Markdown templates prefill title, labels and description; **issue forms** (YAML) show their fields (text, long text, dropdowns, checkboxes), mark required ones, and write the description as `### Field` sections, the same shape GitHub and Forgejo use. |
| `…/board` (`?milestone=`) | **Board**: To do, In progress, In review and Done. Drag a card or use its **Move to** menu (keyboard and screen readers). Optional milestone filter. |
| `…/issues/{n}` | Description, timeline (comments, closed/reopened, labels added or removed, mentions from other issues, pull requests and commits), **Comment**, **Close with comment**, **Reopen**. Sidebar: Labels, Assignees and Milestone (each edited in place), Linked pull requests, Participants. The timeline also shows assignments and milestone changes. |

How V19 decides:

- **Merge check** is computed live by the same `evaluatePull` the 5-minute run uses (`forgejoMergeCheckClient.ts`), so the page and the posted `v19/merge-check` status always agree. The status now links to the pull request in V19 Code.
- **Merge** (`POST /api/dashboard/forgejo-code/merge`, roles with `actions:apply`): V19 re-runs the merge check, requires the head commit the reviewer saw (`head_commit_id`), refuses conflicts, then merges; the server's own branch protection still applies. A short comment ("Merged in V19 by …") and audit event `forgejo.pull_merged` record who did it.
- **Comments** (`POST /api/dashboard/forgejo-code/comment`, any member) are posted with V19's account, starting with the person's name; audit `forgejo.pull_commented`.
- **Line comments** (`POST /api/dashboard/forgejo-code/line-comment`, any member) are a one-comment review on the exact head commit the reviewer was looking at. If someone pushed since the page loaded, V19 refuses (line numbers may have moved) instead of landing the comment on the wrong line. Audit `forgejo.pull_line_commented`.
- **Conversations** on a line: comments on the same line and the same original text are one thread. A thread stays on the current diff while that line still reads the same; once the line changes it moves under "Outdated conversations". The server has no API for resolving threads, so **Resolve / Reopen** (`POST /api/dashboard/forgejo-code/thread`, any member) is recorded by V19 (audit `forgejo.pull_thread_resolved` / `forgejo.pull_thread_reopened`) with who did it, and V19's record wins over the server's own state. The merge section says how many conversations are still open.
- **Suggested changes** (`POST /api/dashboard/forgejo-code/suggestion`, any member; the server's branch protection still applies): V19 commits the suggested line to the pull request's branch as the person ("Apply suggestion from … to path", "Applied in V19 by …"), then resolves the thread. It refuses if someone pushed since the page loaded, if the line no longer reads what was commented on, for branches in a fork, for files that aren't editable text, or when the line already says that (the thread shows "Already in the code"). The server also refuses if the file changed underneath. Audit `forgejo.pull_suggestion_applied`.
- **Several suggestions at once** (same route with `items`, 2 to 20): one commit ("Apply N suggestions from code review", listing each line and who suggested it), all or nothing. If any one is outdated, on the same line as another, or already in the code, nothing is committed and V19 names that suggestion. Each applied thread is resolved. Audit `forgejo.pull_suggestions_applied`.
- **Editing files** (`POST /api/dashboard/forgejo-code/edit`): commits with V19's token and the person as the commit's author ("Edited in V19 by …"). Opening a pull request is open to any member; committing straight to a branch needs a role with `actions:apply` and is refused on protected branches. Refused when the file changed since it was opened, when a new file's name is taken, and when the added lines look like a secret (V19 names the line; keep it in Secrets instead). Audit `forgejo.file_edited` / `forgejo.file_added`.
- **Blame**: the server has no blame API, so V19 reads the file's last 30 versions and matches lines between them. When the file's history at a path starts with a rename (read from that commit's diff), V19 carries on under the old name from the commit before it, up to 5 renames. Lines older than the versions read are shown as older rather than guessed.
- **Renaming and deleting files** (same edit route, `newPath` or `remove: true`): a rename is one commit that moves the file (its history follows) and can change it at the same time; it's refused when the new path is taken. A delete needs the blob the page was opened on, so a file someone changed meanwhile isn't deleted blind. Same roles, protected-branch rule and pull request option as editing. Audit `forgejo.file_renamed` / `forgejo.file_deleted`.
- **Range comments**: the server keeps one line per comment, so V19 anchors the comment on the last line and stores the first line plus a fingerprint of the lines in a hidden note at the top of the comment. A suggestion in it replaces the whole range, and is applied only while those exact lines are unchanged (alone or with others; overlapping ranges are refused).
- **Issue templates**: read from the server's `issue_templates` API on the default branch; labels from a template are only preselected when the repository has them.
- **Board** (`issues` route, action `move`): the server has no projects API, so the column lives on the issue itself: a `status/to-do`, `status/in-progress` or `status/in-review` label (V19 creates the label the first time), and Done closes the issue; moving it out of Done reopens it. The board therefore reads the same on the server, in its API and in other tools. Issues nobody has placed sit in To do, or in In review on their own while an open pull request mentions them (`#12`). Shows up to 100 open issues and the 25 most recently closed. Audit `forgejo.issue_moved`.
- **Issues** (`POST /api/dashboard/forgejo-code/issues`, any member; action `open`, `comment`, `labels`, `assignees` or `milestone`): opened, commented on, closed, reopened and labelled with V19's account, signed with the person's name ("Opened in V19 by …", "**Name** (via V19):", "Closed in V19 by …"); the issue page shows that person rather than V19's account. Assignees must be people who can be assigned on the repository (V19's own account is left out). Audit `forgejo.issue_opened`, `forgejo.issue_commented`, `forgejo.issue_closed`, `forgejo.issue_reopened`, `forgejo.issue_labeled`, `forgejo.issue_assigned`, `forgejo.issue_milestoned`.
- **Opening a pull request** (`POST /api/dashboard/forgejo-code/open`, any member) refuses duplicates (links to the open one) and branches with nothing new; the description ends with "Opened in V19 by …". Audit `forgejo.pull_opened`.
- **Risk** (`pullRisk.ts`, pure): file count and size, sign-in/security, payments, database migrations, infrastructure, pipelines, containers, dependencies, `.env`/key files, CODEOWNERS changes, deletions, binaries, code without tests, and secrets in added lines (AWS keys, private keys, GitHub/Slack/Stripe/Google tokens, hard-coded passwords). Same input, same answer; a possible secret is always Critical.
- **AI review summary** (`POST /api/dashboard/forgejo-code/summary`, asked for by a person): the model gets the risk result as ground truth, the description and up to 24,000 characters of diff, with secrets redacted before sending. Without AI it falls back to a summary built from the risk result and says so.

Compared with GitHub's pull request page: the merge button is tied to the deploy rules of the
environments the branch feeds (not just "required reviews"), approval can be given in V19 by the
environment's approvers with a written reason, every review counts only on the exact head commit,
the risk check is deterministic and explains itself per file, secrets in a diff are flagged before
merge, and everything lands in one audit trail with deployments. Before a pull request even
exists, the compare page shows its risk and exactly which rules merging into the target will
need, so nobody finds out about a missing change ticket at merge time. Review
conversations, suggested changes and issues all happen in V19 too, signed with the person's name
and in the same audit trail. A suggestion can't be applied to a line that has changed since it was
written, and an already-applied one says so instead of making an empty commit. Files are edited
in the browser with the same secret check as pull requests, before the commit rather than after.
Blame keeps a line's real author through renames, a range suggestion can only be applied while
the lines it was written against are unchanged, a delete can't remove a file someone just edited,
and the board needs no separate project data: it is the issues' own labels and state.
Still on the server itself for now: boards spanning several repositories and the wiki. Saved
replies moved into V19 on December 12 (see Review requests, reactions and saved replies).
Demo: `devops_pipeline` steps 18b, 18c, 18d, 18e and 18f.

## First real repository: CarPilot (December 3, 2026)

Samir picked his CarPilot repository (iOS, Android, backend, operator dashboard; one branch) as the
first repository to live on V19 Code. It's his own repository, not V19's, so it can become the main
copy there; V19's own code stays on GitHub until Samir says otherwise.

Rehearsal (throwaway Gitea 1.24 server, which has the same API as Forgejo, in a cloud workspace;
Forgejo itself is used on the real server): the copy matched GitHub commit for commit; with
`v19/merge-check` required on main, the server refused the merge while V19 said Waiting; an outside
approval made it Can merge; a new push after the approval put it back to Waiting; a change-ticket
rule showed Blocked until CHG10423 was in the title; a direct push to main was refused. Second
round, with CarPilot's GitHub-style `.github/CODEOWNERS` (`CarPilot/ @reviewer`): an approval given
in V19 and one from a non-owner both left the iOS change Waiting with `CarPilot/CarPilotApp.swift`
listed; the code owner's approval made it Can merge and the server merged it; an approval left by
V19's own account didn't count.

Moving it for real, once the free Oracle server is up:

1. Create `samir/CarPilot` on V19 Code and push every branch and tag from GitHub (`git push --mirror`);
   check commit counts and the head of every branch match.
2. Protect `main`: no direct pushes, require `v19/merge-check`; register the repository in V19 and
   add a deploy rule for main.
3. Make V19 Code the main copy: add a Forgejo **push mirror** to GitHub, so GitHub becomes the
   automatic backup (every push to V19 Code reaches GitHub within minutes). Point local clones at
   V19 Code (`git remote set-url origin …`).
4. CI: CarPilot's `.github/workflows/ci.yml` stays as it is. Forgejo Actions reads GitHub-style
   workflows; it needs one runner (forgejo-runner, on the same free server for Linux jobs). Jobs that
   need macOS (the iOS build) keep running on GitHub through the backup copy until we have a Mac runner
   (Step 2 of the desktop-release plan); the workflow is checked job by job before switching.
5. Rollback at any step: GitHub has every commit, so switching back is `git remote set-url` and
   removing the push mirror.

## Move a repository to V19 Code in one click (December 6, 2026)

The CarPilot steps above are now one action in the cockpit: Integrations → V19 Code → **Move a
repository to V19 Code** (owners and admins; `POST /api/dashboard/forgejo-move`). Pick a GitHub
repository registered in V19, then:

- **Check readiness** reads the repository on GitHub and your server and lists each item as Ready,
  Needs a look or Blocked: server connected, name on V19 Code free and valid, size (over 2 GB can run
  past the five-minute limit; then choose Check the copy later), what's copied, CI (`runs-on` read from
  up to 30 workflow files: macOS or Windows jobs keep running on GitHub through the backup copy until
  such a runner exists; runner expressions need a look), deploy rules and secrets (GitHub never
  reveals secret values, so add them on V19 Code by hand).
- **Rehearse** copies everything (history, every branch and tag, issues, pull requests and their
  comments, labels, milestones, releases, wiki) through the server's GitHub migration under
  `<name>-rehearsal-<date>`, using V19's GitHub App token for that copy only, then checks every
  GitHub branch and tag is on the copy at the same commit. Nothing on GitHub changes.
- **Move** does the same under the repository's own name, and only once the copy matches: protects
  the default branch (no direct pushes, `v19/merge-check` required), registers the copy in V19 with
  the GitHub repository's deploy rules, and adds a push mirror (on each push and hourly) so GitHub is
  the backup. The mirror needs a GitHub token with Contents: read and write on that repository; V19
  passes it to the server and doesn't store or log it. Switching back is pointing clones at GitHub and
  removing the mirror.

Repositories on the do-not-move list (`V19_CODE_MOVE_LOCKED_REPOS`, comma-separated; when unset it is
`sahme209/visionxixlabs`, so V19's own code stays primary on GitHub until Samir says otherwise) can be
rehearsed but not moved. A workspace enrolled in Governance refuses the move. Every step is audited
(`code.repo_move_started`, `code.repo_move_checked` when the copy differs, `code.repo_move_rehearsed`,
`code.repo_moved`). Code: `lib/integrations/forgejo/repoMove.ts` (pure decisions and request bodies),
`repoMoveRun.ts` (IO), `components/cockpit/ForgejoMoveRepository.tsx`.

### The page as one path (December 7, 2026)

The V19 Code page now opens with the path a team actually takes, built from V19's own records only
(the connection row, registered repositories, enabled deploy rules and the move audit events; no call
to the server or GitHub, so it is instant): **Connect your server → Rehearse a move → Move a repository
→ Hold pull requests to your rules**. Each step says what is true now ("Connected as dana, checked
2 min ago", "acme/app-rehearsal-20261207 matched GitHub 3 h ago") and the next step sits first with its
one button. Anything that needs a person comes before anything else: a disconnected server, a copy that
didn't match GitHub, or a move whose final step failed. The panel the next step needs is shown first,
unfinished panels follow and finished ones fold away behind one line. Recent moves lists the last five
results with how long ago. In the Move panel, readiness lists blockers first with a count line ("1
blocked · 2 need a look · 5 ready"), and a matching rehearsal offers **Now move acme/app**, which
switches to a move of the same repository and checks it straight away. If V19's records can't be read,
the path is left out rather than guessed. Code: `lib/integrations/forgejo/codePath.ts` (pure),
`codePathRun.ts` (reads), `components/cockpit/CodePathRail.tsx`.

## Advanced level (December 5, 2026)

Samir: "take things to the very next advanced, powerful level". First big step for V19 Code:

- **Needs attention** across every repository on the Code home (see the table above). The pure decision
  is `lib/integrations/forgejo/codeQueue.ts`; the loader is `loadWorkspaceQueue` in `forgejoWorkspace.ts`.
- **Change record** per pull request: the **Change record** button (or
  `GET /api/dashboard/forgejo-code/evidence?repository=&number=&format=md|json|signed`, any workspace member)
  downloads one file with the pull request's identity, base/head, commits, every review and whether it
  was on the head commit, V19's merge check and its reasons, code owners per file, risk flags, checks,
  V19 approvals with notes, and every `forgejo.*` V19 action on it, ending with a SHA-256 of the JSON
  body so a stored copy can be checked against a fresh download. Each download is audited as
  `forgejo.change_record_exported` with the digest. Built by `changeEvidence.ts` (pure). This is the
  evidence an auditor asks for in a change review; GitHub has no equivalent export.
- **Signed change records and separation of duties in the record** (December 5, 2026; record
  version 2). The record now has a *Separation of duties* section: who wrote or committed the change,
  whose approvals counted, whose didn't and why, who merged it and whether they also wrote part of it,
  and whether the rule was met. When the server has `AUDIT_SIGNING_KEY` set, V19 signs the JSON body
  with **Ed25519** (key derived from that secret with HKDF, `changeRecordSigning.ts`; no second secret).
  **Signed copy** on the pull request page (`format=signed`) downloads one file holding the exact JSON
  text and its signature; the public key is published, unauthenticated, at
  `GET /api/trust/change-record-key`. Anyone can then check a record **offline, without V19**:
  `node scripts/forge/verify-change-record.mjs <file>.signed.json <publicKey>` (Node built-ins only),
  or any Ed25519 tool with the PEM. Pin the public key once; a record signed with any other key is
  refused. This is the independent, customer-held evidence of who approved each production change
  that no forge's own audit log gives (GitHub keeps Git events 7 days and other audit events 180 days,
  inside GitHub). Each download is generated fresh, so a signature matches only the JSON from the same
  download.
- **Insights**, **Go to file** and the **board across repositories** (table above).

- **Actions** tab per repository (`/control/code/{owner}/{repo}/actions`): runs newest first with
  result, workflow, number, trigger, actor, branch, commit, age and duration; filters by result
  (server-side), workflow and branch; a workflow list on the left. A run page
  (`…/actions/runs/{id}`) shows its jobs and opens the first failed one. The job log is parsed
  (`actionLog.ts`, pure) into *Set up job*, one section per step and *Complete job*, with each step's
  status and time; errors and warnings are listed at the top with links to their lines; search filters
  every step; runner bookkeeping is hidden unless asked; **Raw log** downloads the exact text
  (`GET /api/dashboard/forgejo-code/actions?repository=&job=`). Artifacts are listed with sizes.
  **Run workflow** (owners/admins: `POST /api/dashboard/forgejo-code/actions`) starts a workflow that
  has `on: workflow_dispatch` on a chosen branch with `name=value` inputs. It accepts only workflows
  the server lists or that exist in `.forgejo/workflows`, `.gitea/workflows` or `.github/workflows`
  on that branch (the server lists only the default branch's), only existing branches, and is
  audited as `forgejo.workflow_dispatched`. Check links on a pull request open the V19 run page.
  Needs Gitea 1.25+ or Forgejo 16+ for jobs and logs; older servers list runs (from their task list)
  and link to the server for logs. Re-run and cancel aren't in the server's API yet, so they stay on
  the server.

Live-tested against the CarPilot rehearsal server: five open pull requests sorted (all *Checks failing*,
which matched their cancelled CI), 242 files indexed on main, an unknown branch refused, the change
record for #2 exported and audited, and the cross-repository board placed all five issues.

## Search across repositories (December 5, 2026)

`/control/code/search` searches **code** on every registered repository's default branch, plus
**pull requests** and **issues**. Press `/` on any Code page; each repository header has *Search this
repository* (adds `repo:owner/name`).

- Syntax: words (all on one line), `"exact phrase"`, `/regex/`, `repo:`, `path:`, `lang:`/`ext:`,
  `case:yes`. One-letter searches, broken regexes and ones with nested repeats or over 120
  characters are refused (they could run too long on the server). Parsing and matching are pure
  (`codeSearch.ts`).
- Gitea/Forgejo have no code-search API, so V19 downloads each repository's snapshot once per
  commit (`GET /api/v1/repos/{o}/{r}/archive/{sha}.tar.gz`, at most 25 MB compressed and 80 MB
  unpacked; files over 512 KB and binaries skipped; first 20,000 files) and keeps it in memory
  (`tarArchive.ts`, `forgejoSearch.ts`). A push to the default branch makes the next search read the
  new commit. Results: file-name hits first, then most matching lines; 100 files, 5 lines each.
  Unreachable, too-large and partly read repositories are named on the page.
- Pull requests and issues use the server's issue index (`/repos/issues/search`), filtered to the
  workspace's registered repositories, newest first.
- `/` and `t` follow the cockpit's keyboard rules: off with single-key shortcuts, never while typing,
  never as the second key of `g` then a letter (listed in the shortcuts sheet and on /accessibility).

Live test (Gitea 1.25.5, CarPilot): `process.env lang:ts` matched 11 of 87 TypeScript files in
0.1 s (first, uncached read ~0.2 s for 242 files); `"export default" lang:ts` 26 files; `README`
found by name; a nested-repeat regex and a one-letter search refused; issue search for *Receipt*
returned the three matching issues and *receipt* in pull requests the one open pull request.

Actions live test (December 5, 2026, Gitea 1.25.5 with an act_runner): 25 runs listed with the
right totals; *Failed* returned only run 22 and *Succeeded* runs 21, 20, 19; run 22's log put the
warning and the error under its *Prepare* step and marked it failed; a run found by its number from a
check link; a missing run refused; *Run workflow* started `v19-integration.yml` (only on
`actions-demo`) with `suite=refunds`, recorded in the audit log, while an unknown workflow and branch
were refused.

## Repository home and review polish (December 5, 2026)

- **Last change per entry.** The file list on a repository home and folder pages shows, next to
  every file and folder, the title of the commit that last touched it and how long ago (from the
  contents API's `last_commit_sha`/`last_committer_date`, Gitea 1.23+ and Forgejo 10+; titles read
  for up to 30 distinct commits per folder). Older servers simply show the list without them.
- **Languages.** The repository home's side panel shows a GitHub-style language bar from
  `/repos/{o}/{r}/languages`; languages under 0.5% are folded into *Other*.
- **Viewed marks.** On *Files changed*, each file has a **Viewed** checkbox. Ticking it folds the
  file away and the side list shows a tick and an "N of M files viewed" progress bar; a filter box
  appears for more than six files. Marks are kept in this browser per file *version* (a fingerprint
  of its diff, `reviewMarks.ts`), so a file that changes after you viewed it comes back unticked.
  They are a reviewer's own reading aid: they are not shared and do not count as an approval.
- **Split diff and changed-word marks.** *Files changed* has a **Unified / Split** switch. Split
  puts each removed line beside the line that replaced it (runs of removals paired with the
  following additions, like GitHub), and both views mark the exact words that changed inside a
  paired line (`splitDiff.ts`). Every line on either side keeps its comment and suggestion button,
  and conversations sit under their row. The choice is remembered in the `v19_diff_layout` cookie;
  `?diff=split` or `?diff=unified` in a link overrides it for that view.

## History, branches and releases (December 5, 2026)

- **Commit history.** *N commits* on a repository home opens `/commits`: commits grouped by day,
  30 per page, each with its check result (any failure wins, then anything still running, then
  passed), a copyable SHA and a button to browse the files at that commit. A file's **History**
  button (on the file page) shows only the commits that touched that file. An unknown branch or tag
  shows a clear message instead of an empty list.
- **Commit page.** `/commit/{sha}` shows the full message, author and committer, whether the
  signature verified, parent commits, the pull request it was merged in, every check status (linked
  to its V19 run), and the full diff with the same Unified / Split switch as pull requests.
- **Branches.** `/branches` lists every branch: default and protected marks, how far each one is
  behind and ahead of the default branch (counted for the 40 most recent), its open pull request or
  a *New pull request* link, and its history. Owners and admins can delete a branch; V19 refuses
  the default branch, protected branches and branches with an open pull request, and refuses if
  someone pushed after the page was loaded (`head_changed`). Right after a delete, **Restore**
  recreates the branch at the same commit. Both are recorded in the audit trail
  (`forgejo.branch_deleted`, `forgejo.branch_restored`) with the commit.
- **Releases and tags.** `/releases` shows releases with Latest, Pre-release and Draft marks,
  rendered notes, assets with sizes and download counts, and the source code archives; the *Tags*
  tab lists every tag with its commit and archives. Each release and tag has **Deploy with V19
  Hosting**, which opens V19 Hosting with that tag selected. Archive links point at the server
  itself, which checks access, so V19 does not proxy downloads.

## Releases, tags, branches and activity (December 5, 2026)

- **New branch.** Owners and admins choose *New branch* on `/branches`, give a name and pick any
  branch or tag to start from. V19 checks the name against git's rules as you type (no spaces,
  `..`, `~ ^ : ? * [ \`, leading `-` or `/`, trailing `.lock`, and so on), resolves the starting
  point to its commit and creates the branch there. Recorded as `forgejo.branch_created` with the
  commit.
- **New tag.** The *Tags* tab has *New tag*: a name, the branch it points at, and an optional
  message that makes it an annotated tag. Existing tag names are refused before sending. Recorded
  as `forgejo.tag_created`.
- **Draft a new release.** `/releases/new` takes a tag (an existing one is used as it is; a new one
  is cut at the commit the target branch points to now, and that commit is recorded), a title,
  Markdown notes, *Pre-release*, and *Publish release* or *Save draft*. **Generate release notes**
  writes GitHub-style notes: *What's changed* lists each pull request merged into the target since
  the previous full release (the previous release of any kind when this one is a pre-release) with
  its author, *New contributors* names people whose first merged pull request is in this release,
  and *Full changelog* links the comparison. With no pull requests it lists commit titles instead.
  You can edit the notes before publishing. Drafts can be published or deleted from the list;
  deleting a release keeps its tag. Recorded as `forgejo.release_created`, `forgejo.release_published`
  and `forgejo.release_deleted`.
- **Compare tags.** The compare page accepts tags as well as branches, so *Compare with v1.0.0* on
  each release shows exactly what changed between releases. Opening a pull request is offered only
  when both sides are branches.
- **Contributors and activity.** *Insights* now shows commits per week for the last 26 weeks,
  commits by weekday (UTC), and every contributor ranked by commits with lines added and removed,
  a weekly trend and their first and last commit. It reads the latest 400 commits on the default
  branch (the Forgejo API has no contributor statistics) and says so when there are more.
- **Checked against a live server.** Tag create and duplicate refusal, release draft and publish,
  a release on a brand-new tag, delete, generated notes, branch from a tag and per-commit line
  counts were run against Gitea 1.25.5 before merge.

## Stacked pull requests (December 8, 2026)

GitHub has no built-in way to land a stack of pull requests (each built on the one below it): after
the bottom one is squash-merged, the next one still lists the bottom one's commits in its diff, and
deleting the merged branch can close the pull requests that targeted it. V19 Code handles the
stack itself.

- **Seeing the stack.** A stack is a chain of open pull requests where each one targets the branch
  of the one below it, in the same repository (`lib/integrations/forgejo/pullStacks.ts`, pure).
  A branch two open pull requests come from is ambiguous, so nothing stacks on it; fork branches and
  loops never count; V19 reads at most 100 open pull requests. The pull request list shows
  *Stack 2/3* on each member, and the pull request page has a *Stack* card: the chain bottom first,
  the one you're on marked, and what merging does. One that builds on another says it merges into
  that branch, not into the branch the stack lands on.
- **Landing it.** When a pull request is merged from V19, every open pull request that targets its
  branch is pointed at the merged one's target and brought up to date by merging that target into
  its branch (the server's *update branch*, never a force-push), so its diff shows only its own
  change again. V19 merges without deleting the branch, moves the pull requests above, and only then
  deletes it when asked, so none is closed because its target went away. A pull request that
  conflicts after moving is reported and gets a comment asking for the branch to be updated by hand;
  one V19 couldn't move keeps its target and the branch is kept. If V19 can't read every open pull
  request, it keeps the branch and says why. Each moved pull request gets a comment that approvals
  on its earlier commit no longer count (the merge check already works per commit). The merge result
  says all of this in one sentence, and the step is recorded as `forgejo.pull_restacked` with each
  outcome.
- **Checked against a live server.** On Gitea 1.25.5: a squash merge without deleting leaves the
  child's diff polluted; pointing it at `main` and updating it with `style=merge` gives a diff of the
  child's own files only; deleting a base branch while a pull request targets it is what V19 avoids.

## Merge queue (December 9, 2026)

On a busy branch, pull requests that each pass on their own can still break `main` together, and
re-running every pull request's checks against the latest `main` before each merge is slow. V19 Code
has a merge queue that tests each pull request together with `main` and everything ahead of it, and
merges them in order. Forgejo and Gitea have no merge queue of their own.

- **Adding.** On a pull request whose V19 merge check passes and that has no conflicts, *Add to merge
  queue* sits next to the merge button (`POST /api/dashboard/forgejo-code/merge-queue`, a role that may
  apply changes). The merge style and *Delete branch* go with it, and it is tied to the exact head
  commit. While queued, the page shows *In the merge queue · N of M* with what is happening and
  *Take out of the queue* (`DELETE` on the same route), plus a *Merge queue* card with the queue for
  that target branch; the list shows *Queued N/M*.
- **Testing (speculative).** Each entry gets its own branch `v19-queue/<base>/pr-<n>`: the pull
  request's head with what it's tested on merged into it (the base, or the test branch of the entry
  ahead), so entry 2 is tested together with entry 1 while entry 1 is still running. Up to 5 are
  tested at once, one new test is started per run. The merge is done by the server's own *update
  branch* on a short-lived helper pull request that V19 closes straight away (hidden from V19's list);
  the API has no plain "merge these two" call. The pull request's own branch is never changed, so
  approvals keep counting. The repository's CI must run on pushes to `v19-queue/**`.
- **Checks.** With branch protection requiring status checks on the base, exactly those must pass on
  the test commit (`v19/merge-check` is ignored there; it describes the pull request). Without
  required checks, every check that reports must pass; if none reports within 10 minutes the test
  counts as passed without checks, and the merge comment says only a clean merge was proven. A
  required check that never reports fails the test after an hour.
- **Merging.** Only the first entry merges, through the same path as *Merge* in V19
  (`mergePullFromV19`: the merge check runs again and the server's branch protection applies), as the
  person who added it. Before merging, V19 checks `main` still holds exactly the files the test was
  built on (a fingerprint of the root folder's entries; the API reports the commit's own hash as its
  tree's, so tree hashes can't be compared). If someone pushed to `main` or merged outside the queue,
  it is tested again instead. After a merge the entries behind keep their tests only if `main` now
  holds exactly the files the merged test held. A merge the server refuses is tried on the next two
  runs (right after a merge, the server is still working out whether the next one can merge) before
  it counts as refused; a merge check that no longer passes fails at once.
- **Leaving.** A new push, closing, merging outside the queue, failing checks, a time-out, a conflict
  with the ones ahead or a refused merge takes the entry out with a comment on the pull request, and
  everything tested on top of it goes back to waiting and is rebuilt without it. A failed test branch
  is kept until the pull request is added again so people can look at what ran.
- **Running.** The cron `/api/cron/v19-code-queue` runs every minute (`V19_CODE_QUEUE=off` pauses it;
  nothing is taken out), and adding a pull request runs the queue at once. Each step is guarded by a
  compare-and-swap on the entry's state, and a test claimed but never set up goes back to waiting
  after 5 minutes. A merge claimed by a run that was cut off before writing its outcome is released
  after 5 minutes and tried again (the base and head are checked again first; a pull request that did
  merge shows as closed and leaves the queue, so nothing merges twice). Workspaces are visited in a
  fresh random order each run; the ones a run has no time for are reported as `deferred`. While
  paused, the Engine page shows the job as idle. Pure rules in `lib/integrations/forgejo/mergeQueue.ts`, the server side in
  `mergeQueueServer.ts`, table `CodeMergeQueueEntry` (migration `20261209020000_code_merge_queue`,
  one active entry per pull request). Audit `forgejo.merge_queue_added|removed|failed|merged`.
- **Checked against a live server.** On Gitea 1.25.5 with branch protection requiring `ci/test`, four
  pull requests were queued: the second was tested on the first's test branch while the first ran,
  the first three merged in order (the third without a new test, since `main` matched what it was
  tested on), and the fourth, which changes the same line as the third, left the queue as
  conflicting. Two server facts it found: *update branch* on a branch that is already up to date
  answers with an error (V19 checks first and skips it), and a merge right after another one can be
  refused for a moment (V19 tries again).

## Signed commits and linear history (December 9, 2026)

V19 reads two rules from the server and applies them before it merges a pull request (from the pull request page or the merge queue):

- **Signed commits.** When branch protection on the target branch requires signed commits, every commit of the pull request must be verified as signed by the server (`verification` on `GET /pulls/{n}/commits`). V19 lists each commit with Verified, Not signed, Not verified or Not known and its signer on the pull request page ("Signatures and history"). A signature V19 couldn't read is never a pass, and only the first 50 commits are listed, so a longer pull request into such a branch waits. Refused merges say `unsigned_commits` with the commits named.
- **The server's own signing key.** A branch that requires signed commits only takes merges the server can sign. Without a key (`GET /repos/{o}/{r}/signing-key.gpg` answers 404) the server refuses every merge into it ("wont sign: nokey"); V19 says so up front (`server_cannot_sign`) instead of a bare refusal.
- **Linear history.** A repository that doesn't allow merge commits keeps a linear history. V19 offers only the merge styles the repository allows (`allow_merge_commits`, `allow_rebase`, `allow_squash_merge`), and for a pull request that contains merge commits in such a repository only Squash (a rebase can't keep them). Other styles are refused with `merge_style_not_allowed`.
- **Stacked pull requests.** After a merge, pull requests built on it move to its target. In a linear repository they are rebased (`POST /pulls/{n}/update?style=rebase`, when the server allows it), otherwise merged. When the target requires signed commits V19 only uses an update the server signs: the merge commit of an update by merge is signed with the server's key, but rebased commits come out unsigned, so in a linear repository (or without a server key) V19 moves the pull request and leaves its branch for the author to rebase and sign, and says so.

Branch protection V19 can't read (a token without admin rights) adds no V19 rule; the server still applies its own protection. Seen on a throwaway Gitea 1.25.5 server: signatures read and verified per commit, an unsigned commit refused by V19 and by the server, every merge refused without a server key and accepted with one (the squash commit on main verified with the server's key), merge commits refused in a linear repository, and rebase versus merge updates (rebased commits unsigned, the update's merge commit signed). Rules in `lib/integrations/forgejo/historyRules.ts` (pure), read by `loadHistory` in `forgejoCode.ts`. Tests: `lib/integrations/forgejo/__tests__/historyRules.test.ts` and the merge cases in `forgejoCode.test.ts`. Demo step `18w`. No migration.

## Who signed each commit (December 9, 2026)

Gitea and Forgejo mark a commit Verified when its signing key belongs to any account on the server, even when the commit names someone else as its committer. GitHub calls that Unverified. V19 does too, and shows it on every commit.

- **Badges on the commits list and the commit page.** Each commit shows Verified (the signer is the committer, or the server's own key signed a commit it wrote), Signed by someone else (a valid key that isn't the committer's, red), or Unverified with the reason in plain words ("signed with a key that no account on this server has added", "the signature doesn't match the commit; it may have been changed after signing"). An unsigned commit shows nothing, like GitHub. The commit page writes the explanation next to the badge.
- **Signer versus committer.** The signer is the committer when the key's account is the account the committer email belongs to, or the key's email is the committer email. With nothing to compare (the server names no identities) the server's own Verified stands.
- **The server's own key.** Merges, edits and branch updates the server writes are committed as the person who asked but signed with the server key. V19 reads the server's public key (`GET /repos/{o}/{r}/signing-key.gpg`), takes the key IDs of its key and subkeys from the OpenPGP packets (`lib/integrations/forgejo/openpgpKeyIds.ts`, checked against gpg's own IDs) and matches the ID at the end of the signature check. When that key can't be read a signature by someone other than the committer is shown as Signed (who signed it is not known), never Verified.
- **Signed commits required.** On a branch that requires signed commits, a commit signed by someone else blocks the merge like an unsigned one (`unsigned_commits`, "signed by someone other than its committer"), and a signature V19 can't attribute is "signature not known", never a pass. The pull request's "Signatures and history" card names it Signed by someone else.
- **When the server can't check.** If the commit list with signatures fails, the list is shown without badges and says so, never as unsigned.

Seen on a throwaway Gitea 1.25 server with its own signing key: an unsigned commit (no badge), a commit signed with the committer's uploaded key (Verified), a key no account has (Unverified), the committer's key on a commit naming another email (Gitea: verified; V19: Signed by someone else), and a merge plus a file edit made through the API (signed by the server key, committed as the user: Verified, server's own key). Rules in `historyRules.ts` (`signatureState`, `signerIsCommitter`, `withServerKey`, `signatureBadge`). Tests: `lib/integrations/forgejo/__tests__/commitSignatures.test.ts` and the commit list case in `forgejoHistory.test.ts`. Demo step `18w2`. V19 Code (Forgejo/Gitea) only. No migration.

## Try rules before enforcing them (December 9, 2026)

GitHub rulesets have an "Evaluate" mode, on GitHub Enterprise only: the rules run and report what they would have blocked, but nothing is blocked. V19 Code has it for every workspace, per environment and per rule, so a team can switch on a strict rule, see who it would have stopped, and enforce it once it stops only what it should.

- **Which rules.** V19's own merge rules that an environment has set up: approvals needed (above 1), resolve conversations, commit messages and authors, pull request title and branch name, deploy before merging, file rules, block credentials, dependency review, and up to date before merging. Review by someone who didn't write the change, tests, change tickets and code owners come from the shared deploy rules that also gate deploys, so they are always enforced.
- **Where it is set.** Owners and admins, in cockpit Integrations → V19 Code → "Try rules before enforcing them" (`components/cockpit/ForgejoRuleTrials.tsx`, `/api/dashboard/forgejo-connection/rule-trials`): Put on trial / Enforce per rule and environment. Stored as the environment tag `merge:trial:<rule>` (a rule tag, kept by the desktop tag editor and environments as code), audited `forgejo.rule_trial_on|off`. Only a rule the environment has set up can go on trial (`rule_not_set_up`).
- **What a trial does.** The merge check still reads the rule's evidence and works it out (`decideMergeCheck` decides twice: everything, and the enforced rules only). Only the enforced result is posted as `v19/merge-check` and used by merges from V19, the merge queue and merge when ready; what the trial rules would have added is reported as `trial` on the verdict. A rule on trial in one environment still blocks when another environment covering the same branch enforces it. An approval count on trial isn't asked for by V19 merge approvals either.
- **Where it shows.** The pull request checklist marks those lines with a Trial pill ("would wait", "would fail", or just Trial when it passes) and they never hold the merge; the compare plan leaves them out of what merging needs and lists them as "On trial, shown but not blocking". A merge from V19 that a trial rule would have stopped says so in its comment and records `trialRules` on `forgejo.pull_merged`.
- **Insights.** The merge check cron records each pull request head a trial rule would have held (`forgejo.rule_trial_held`, once per head and set of rules). The cockpit counts, per rule on trial, the distinct pull requests held and the merges through V19 it would have stopped in the last 30 days (newest 2,000 records each, said when capped). An unreadable count is said, never shown as nothing.

Seen on a throwaway Gitea 1.25.5 server: a pull request 2 commits behind main, approved in V19, got `v19/merge-check` success with up to date on trial, and the checklist showed Up to date waiting with the Trial mark; with the rule enforced the next check was pending on `branch_behind`. Rules in `lib/integrations/forgejo/ruleTrials.ts` (pure), server in `ruleTrialServer.ts`. Tests: `lib/integrations/forgejo/__tests__/ruleTrials.test.ts`. Demo step `18x1`. V19 Code (Forgejo/Gitea) only; never claimed for GitHub repositories. No migration.

## Exceptions to merge rules (December 9, 2026)

GitHub rulesets let named people bypass a rule (on Enterprise, a "bypass request" asks someone else first). V19 Code does it per pull request and per rule, always approved by a second person, and the exception is written down.

- **Switch.** Owners and admins switch it on per environment in cockpit Integrations → V19 Code → "Exceptions to merge rules" (`components/cockpit/ForgejoMergeExceptions.tsx`, `/api/dashboard/forgejo-connection/merge-exceptions`), stored as the rule tag `merge:exceptions`, audited `forgejo.merge_exceptions_on|off`. Switching it off withdraws every open request.
- **Which rules.** Shape rules only: resolve conversations, commit messages and authors, pull request title and branch name, deploy before merging, file rules, dependency review, up to date before merging. Review by someone who didn't write the change, the approvals count, tests, change tickets, code owners and block credentials can never be excepted (a found credential has its own one-finding allowance).
- **Asking.** On the pull request page, a person who may merge sees "Ask for an exception" when an excepted-capable rule holds the merge. They tick the rules and write a reason (20–500 characters). `requestMergeException` (`forgejoMergeExceptions.ts`) checks the head is still current and that each rule is enforced by an environment that allows exceptions (`rule_not_enforced`, `exceptions_not_allowed`), then files one approval request per environment (`DeployApprovalRequest` kind `exception`, one approver, the environment's approver group, valid 24 hours), audited `forgejo.merge_exception_requested`. Asking again for the same rules returns the open request.
- **Approving.** It appears in the existing approval queues (cockpit Deploy approvals, desktop Deployments → Approvals and Needs you) under "Exceptions to merge rules". The approver can't be the person who asked, even in a one-person workspace, and can't have written a commit in the pull request (`approver_wrote_change`; `change_writers_unverifiable` when the commits can't be read). Audited `forgejo.merge_exception_approved|rejected`.
- **What it does.** `decideMergeCheck` decides a third time with the excepted rules switched off for that environment. It counts only for the exact head commit it was asked for, only while the environment still allows exceptions, the approver rule is unchanged and the approver still qualifies; a new push needs a new exception. Another environment enforcing the same rule without allowing exceptions still blocks. Checklist lines read "Exception approved"; the merge comment names the exception and `forgejo.pull_merged` records `exceptedRules` and `exceptedReasons`; the exception is then marked used.

Rules in `lib/integrations/forgejo/mergeExceptions.ts` and `exceptionReason.ts` (pure), server in `forgejoMergeExceptions.ts` and `mergeExceptionsServer.ts`. Tests: `lib/integrations/forgejo/__tests__/mergeExceptions.test.ts`, `forgejoMergeExceptions.test.ts`. Demo step `18x0`. V19 Code (Forgejo/Gitea) only; never claimed for GitHub repositories. No migration.

## Require branches to be up to date before merging (December 9, 2026)

GitHub's strict required status checks: a pull request merges only when its branch already holds the target branch's latest commit, so its checks and approvals were given on exactly what lands. Gitea's own `block_on_outdated_branch` is all-or-nothing per branch and knows nothing of V19's merge queue, so V19 enforces it per environment.

- **The rule.** Owners and admins switch it on per environment in cockpit Integrations → V19 Code → "Require branches to be up to date" (`components/cockpit/ForgejoUpToDateRule.tsx`, `/api/dashboard/forgejo-connection/up-to-date-rule`, tag `merge:up-to-date`, audit `forgejo.up_to_date_rule_on|off`). It applies to pull requests into any branch with a deploy rule for that environment.
- **How V19 tells.** It asks the server which commits of the target branch the head doesn't have (`GET /compare/{head}...{target}`, `loadFreshnessEvidence` in `upToDateEvidenceServer.ts`). Behind → `v19/merge-check` waits on `branch_behind` and names how many commits; a comparison that fails or comes back odd → `freshness_unverifiable`, which fails. It is shown in the pull request checklist (Up to date) and the compare plan (`upToDate`), and enforced on every merge from V19.
- **The merge queue counts.** Like GitHub, a pull request in the merge queue (or set to merge when ready through it) on the same head and target is up to date: the queue tests it on top of the latest target and merges only when that target still holds exactly what it tested. "Add to merge queue" is offered when being behind is the only thing missing.
- **Update branch.** The pull request page shows how far behind the branch is and, for people who may merge, Update branch (`POST /api/dashboard/forgejo-code/update-branch`, `updatePullFromV19`): the server merges the target into the branch, or rebases it in a repository that keeps linear history (the same choice V19 makes when it restacks). When the target requires signed commits only an update the server signs is used (a merge, with the server's own key); otherwise V19 says to update on your machine and push signed commits. Refused when the head moved since the page loaded (`head_changed`) or the branch is already up to date (`already_up_to_date`; the server answers an error then). The new head needs fresh approvals, which the confirmation says. Audited `forgejo.branch_updated` and commented on the pull request.

Seen on a throwaway Gitea 1.25.5 server: a pull request three commits behind main read as behind by 3 (the commits named), the merge check waited on `branch_behind`; Update branch by merge gave a new head that was 0 behind and the rule then passed; updating an up-to-date branch is refused by the server. Rules in `lib/integrations/forgejo/upToDateRule.ts` (pure). Tests: `lib/integrations/forgejo/__tests__/upToDateRule.test.ts`. Demo step `18x2`. V19 Code (Forgejo/Gitea) only; never claimed for GitHub repositories. No migration.

## Resolve every conversation before merging (December 9, 2026)

GitHub can require every review conversation to be resolved before a pull request merges. Gitea and Forgejo have no such branch protection setting, so V19 enforces it itself.

- **Where it is set.** Per environment, by owners and admins: cockpit Integrations → V19 Code → "Resolve conversations before merging" lists every environment a V19 Code repository deploys to (from its deploy rules) with Switch on / Switch off. It is stored as the environment tag `merge:conversations-resolved` and audited `forgejo.conversation_rule_on|off`. It applies to pull requests into any branch with a deploy rule for that environment.
- **What it checks.** Every conversation on the pull request's diff lines (comments on the same line while it read the same) must be resolved, either on the server's page or in V19; the latest V19 resolve or reopen wins over the server's mark. Conversations on earlier commits count too.
- **Where it is enforced.** In `v19/merge-check` (reason `conversations_unresolved`, pending) every 5 minutes and on "Check now", on the pull request page's merge checklist (Conversations), on the compare page's list of what the branch needs, and again when V19 merges (from the page or the merge queue), so a pull request with an open conversation is refused `merge_check_not_passing`. With `v19/merge-check` required in the server's branch protection, the server refuses it too.
- **Never a pass by default.** When V19 can't read every conversation (a request fails, a full page of 50 reviews, more than 30 reviews with comments, a review without an id, or more than 1,000 V19 resolve records), the check fails with `conversations_unverifiable` instead of passing.

Rules in `lib/integrations/forgejo/conversationRule.ts` (pure) and `mergeCheck.ts`; evidence read by `loadConversationEvidence` in `conversationEvidenceServer.ts`; setting in `conversationRuleServer.ts` and `/api/dashboard/forgejo-connection/conversation-rule`. Tests: `lib/integrations/forgejo/__tests__/conversationRule.test.ts`. Demo step `18x`. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories, where GitHub's own setting applies. No migration.

## Merge when ready (December 9, 2026)

GitHub's auto-merge merges a pull request once its requirements pass. Gitea and Forgejo have "merge when checks succeed", but it only knows the server's own status checks. V19's merge when ready waits for every V19 rule as well: approvals in V19, change tickets, code owners, separation of duties, conversations, history rules and the server's checks.

- **Switching it on.** On a V19 Code pull request page that isn't ready yet, a person who may merge presses **Merge when ready** with the merge style and branch deletion they chose (and, where the merge queue is available, optionally "through the merge queue"). V19 refuses at once what waiting can't fix: a closed pull request, a head that moved since the page loaded, or a merge style or unsigned commits the history rules refuse. At most 50 pull requests per workspace wait at once. Recorded as `forgejo.auto_merge_on` and as a comment on the pull request.
- **While it waits.** The one-minute merge queue run (`/api/cron/v19-code-queue`) looks at each waiting pull request: V19's merge check on the current head, conflicts and draft state. The page shows "Merge when ready · on", what it is still waiting on in plain words, who switched it on and the days left, with Switch off; the list shows "Merges when ready". Anything V19 can't read means wait, never merge.
- **When it's ready.** V19 merges it as the person who switched it on through `mergePullFromV19`, which checks everything again on that exact commit (audit `forgejo.auto_merge_merged`), or adds it to the back of the merge queue when they chose that (`forgejo.merge_queue_added` with `byAutoMerge`). If the merge check changes its mind at that moment (an approval went stale), it goes back to waiting. A merge the server refuses is tried again on the next two runs; history refusals switch it off at once.
- **What switches it off.** A new push (the person switched it on for the commits they had looked at; switch it on again once the new ones are reviewed), closing the pull request, merging it another way, adding it to the merge queue by hand, two weeks without becoming ready, a refused merge, or a person pressing Switch off. Each is a comment on the pull request (except close and merge elsewhere) and `forgejo.auto_merge_off` with the reason; the page then says how it last ended.

Stored as a `CodeMergeQueueEntry` in the state `waiting` (`reason` `via_queue` when it should join the queue, `reasonContexts` = what it waits on; endings stored as `auto:<how>` so the queue's own history leaves them out). Rules in `lib/integrations/forgejo/autoMerge.ts` (pure), server in `mergeQueueServer.ts` (`enableAutoMerge`, `disableAutoMerge`, `tickWaiting`), route `POST|DELETE /api/dashboard/forgejo-code/auto-merge` (a role that may apply changes). Tests: `lib/integrations/forgejo/__tests__/autoMerge.test.ts`. Demo step `18y`. `V19_CODE_QUEUE=off` pauses it with the queue. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories. No migration.

## Review and commit rules (December 9, 2026)

GitHub can require a number of approving reviews and, with rulesets, restrict what commit messages say and which email addresses author commits. Gitea and Forgejo can require a number of approvals in branch protection, but they have no rule on commit messages or commit authors. V19 adds all three, per environment, and enforces them in its own merge check.

- **Where they are set.** Owners and admins open cockpit Integrations → V19 Code → "Review and commit rules", which lists every environment a V19 Code repository deploys to (from its deploy rules). Change opens three fields: approvals needed (1 to 6), what every commit message must do (say anything, name a ticket, or follow Conventional Commits) and up to 5 email domains for commit authors and committers. Stored as environment tags `merge:approvals:<n>`, `merge:commit-message:ticket|conventional` and `merge:author-domain:<domain>`; each change is audited `forgejo.commit_rules_changed` with the rules before and after. They apply to pull requests into any branch with a deploy rule for that environment; when a branch feeds several environments the strictest count applies.
- **Approvals.** That many approvals on the latest commit from people who didn't write or commit any of it (separation of duties as before; V19's own account never counts). The check waits with `approvals_short` and says "has 1 of 2". An approval given in V19 needs the same number of approvers: a merge approval request asks for at least that count, and an approval with fewer doesn't count.
- **Commit messages.** "Names a ticket" accepts a CHG, INC or REQ number, or a key like ABC-123, anywhere in the message (UTF-8, SHA-256 and similar standard names don't count). "Conventional Commits" checks the first line, like `fix: …` or `feat(api)!: …`. A breaking commit fails the check with `commit_message_rule` and is named by its short hash.
- **Commit authors.** Every commit's author and committer email must be at one of the domains, exactly (a subdomain is a different domain). A breaking commit fails with `commit_author_domain`, named with its email. A hidden or no-reply email fails.
- **Merge commits are left out** of both commit rules: the server makes them when a branch is updated from its base (also by V19's stacks and merge queue), and their message and committer come from whoever pressed Update. Their changes already passed into the base. Squash and rebase commits made by the merge itself are not part of the pull request and are not checked.
- **Never a pass by default.** The commits are read with the pull request's commit list (up to 250). When V19 can't read every commit, the commit rules fail with `commits_unverifiable`.
- **Where it shows.** `v19/merge-check`, the pull request page's merge checklist (Review with the count, Commit messages and Commit authors with the commits that break them), the compare page's list of what the branch will need, and every merge from V19 (page, merge queue and merge when ready), which runs the same check.

Rules in `lib/integrations/forgejo/commitRules.ts` (pure) and `mergeCheck.ts`; commits read by `listCommitContributors` (`commitFacts`); setting in `commitRulesServer.ts`, `/api/dashboard/forgejo-connection/commit-rules` and `components/cockpit/ForgejoCommitRules.tsx`. Tests: `lib/integrations/forgejo/__tests__/commitRules.test.ts`, `commitRulesServer.test.ts` and the merge approval count cases in `forgejoMergeApprovals.test.ts`. Demo step `18z`. V19 Code (Forgejo/Gitea) only: `loadMergeRules` gives GitHub repositories deploying to the same environment none of the V19 Code-only rules (this also stops the conversation rule from failing GitHub pull requests that V19 can't read conversations for); never claim these rules for GitHub repositories. No migration.

## Review requests, reactions and saved replies (December 12, 2026)

GitHub's review collaboration, in V19 Code.

- **Reviewers card** on every pull request page: one line per reviewer with their deciding answer
  (an approval or change request wins over a later comment, like GitHub; an answer on an older
  commit says so), who is still waiting, and which reviewers are code owners. One sentence on top
  says where the review stands. "Ask someone to review" lists the repository's people (never the
  author or V19's own account); the × beside a waiting reviewer withdraws the request.
- **Code owners asked automatically**: when a pull request opens from V19, and for any pull request
  the merge check run sees opened in the last 15 minutes (not drafts), V19 asks every code owner of
  a changed file, teams expanded, except the author, V19's account and anyone already asked or who
  already reviewed. Once per pull request (an unreadable record counts as asked, so never twice).
  Nobody is asked when the owners can't be read in full: V19 never asks part of the list as if it
  were all of it. "Ask the code owners (n)" does the same by hand for owners not yet asked.
- **Reactions**: GitHub's eight (👍 👎 😄 🎉 😕 ❤️ 🚀 👀) under a pull request's or issue's description
  and every comment. Kept in V19 (`CodeReaction`), because the server only knows V19's own account,
  so a reaction stored there couldn't say who gave it. Hover shows who reacted. When reactions can't
  be read the page says so instead of showing none.
- **Saved replies**: every comment box (pull request, issue, line comment and conversation reply)
  has Saved replies: insert one, name the current text and save it, or delete one. Each person sees
  only their own, up to 100 (`CodeSavedReply`); they are deleted with the person's account.

Requests are made on the server with V19's token (it needs write access), so the server notifies
the people asked. Audit `forgejo.review_requested` (with `auto` and the logins) and
`forgejo.review_request_removed`. Pure rules `lib/integrations/forgejo/reviewRequests.ts`,
requests `reviewRequestServer.ts`, reactions and saved replies `collaborationStore.ts`; routes
`/api/dashboard/forgejo-code/review-request`, `/reaction` and `/saved-replies`. Migration
`20261212100000_code_review_collaboration` must be applied to production with the deploy (without
it reactions say they couldn't be loaded and saved replies can't be saved; review requests work).
Demo: `devops_pipeline` step 18z7.

## Pull request title and branch name rules (December 12, 2026)

GitHub rulesets can require pull request branch names to match patterns and (with metadata restrictions) commit messages to follow a format. Gitea and Forgejo have neither for pull requests. V19 Code checks both, per environment, in its own merge check.

- **Where it is set.** Owners and admins open cockpit Integrations → V19 Code → "Pull request title and branch name" (`components/cockpit/ForgejoNameRules.tsx`, `/api/dashboard/forgejo-connection/name-rules`). Change offers what the title must do (say anything, name a ticket, or follow Conventional Commits) and up to 5 branch name patterns. Stored as environment tags `merge:pull-title:ticket|conventional` and `merge:branch-name:<pattern>` (rule tags, kept by the desktop tag editor and environments as code); each change is audited `forgejo.name_rules_changed` with the rules before and after.
- **Titles.** "Names a ticket" accepts a CHG, INC or REQ number, or a key like ABC-123, anywhere in the title; "Conventional Commits" wants `fix: …` or `feat(scope)!: …`. Same rules as commit messages. A title that breaks it fails the check with `pull_title_rule`; editing the title is enough, the next check (within 5 minutes, or Check now) passes.
- **Branch names.** `*` matches within one part of the name, `**` across slashes, `?` one character: `feature/*`, `fix/**`, `release/v?.*`. Patterns use letters, digits and `. _ / * ? -`, up to 80 characters, with at least one fixed character; `..`, `//` and a leading or trailing `/` are refused. A branch that matches none fails with `branch_name_rule` and names the patterns. When several environments name patterns, the branch must match one pattern of each. A branch can't be renamed on an open pull request, so the checklist says to push it under a matching name and open a new one; the compare page warns before the pull request is opened.
- **Never a pass by default.** When V19 doesn't know the pull request's branch name, the check fails with `branch_name_unverifiable`.
- **Trials and exceptions.** Both rules form the family "Pull request title and branch name", which can be put on trial and, where exceptions are allowed, excepted for one pull request with a second person's approval.
- **Where it shows.** `v19/merge-check`, the pull request page's merge checklist (Title, Branch name), the compare page, and every merge from V19 (page, merge queue and merge when ready).

Rules in `lib/integrations/forgejo/nameRules.ts` (pure) and `mergeCheck.ts`; setting in `nameRulesServer.ts`. Tests: `lib/integrations/forgejo/__tests__/nameRules.test.ts`. Demo step `18z1`. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories. No migration.

## Deploy before merging (December 9, 2026)

GitHub can require a pull request's head commit to have deployed successfully to chosen environments before it merges, but it reads only GitHub's own deployment records. Gitea and Forgejo can't require it at all. V19 can, from its own records of what actually went out.

- **Where it is set.** Owners and admins open cockpit Integrations → V19 Code → "Deploy before merging", which lists every environment a V19 Code repository deploys to. Change offers the workspace's other environments and "Its pull request preview on V19 Hosting"; up to 3 may be ticked. Stored as environment tags `merge:deployed:<slug>` and `merge:deployed:preview`; each change is audited `forgejo.deploy_rule_changed` with the targets before and after. An environment can't require a deploy to itself, and a slug that doesn't name an environment of the workspace is refused.
- **What counts.** For an environment: a V19 governed deploy of that repository and exact head commit that completed with success there (rollbacks don't count), or a V19 Hosting release of it that became healthy there, even if a later release has replaced it since. For the preview: the pull request's own V19 Hosting preview, healthy on that exact commit now. A new push needs its own deploy.
- **Waiting and failing.** A target not yet deployed makes the check wait with `deployment_missing` and names it ("the latest commit hasn't deployed to Staging yet"), so merge when ready and the merge queue wait for it. When V19 can't read its records, or the tag names an environment that no longer exists, the check fails with `deployments_unverifiable`; it never passes by default.
- **Where it shows.** `v19/merge-check`, the pull request page's merge checklist (Deploys), the compare page's list of what the branch will need, and every merge from V19 (page, merge queue and merge when ready).

Rules in `lib/integrations/forgejo/deployRule.ts` (pure) and `mergeCheck.ts`; evidence read by `deployEvidenceServer.ts` (`loadDeploymentEvidence`); setting in `deployRuleServer.ts`, `/api/dashboard/forgejo-connection/deploy-rule` and `components/cockpit/ForgejoDeployRule.tsx`. Tests: `lib/integrations/forgejo/__tests__/deployRule.test.ts`, `deployRuleServer.test.ts`, `loadMergeRules.test.ts`. Demo step `18z2`. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories. No migration.

## File rules: protected paths, blocked file types, a size limit (December 9, 2026)

GitHub's rulesets can refuse pushes that touch chosen paths, add chosen file types or add files over a size. Gitea and Forgejo have none of these. V19 adds them to pull requests on V19 Code, checked on every changed file.

- **Where it is set.** Owners and admins open cockpit Integrations → V19 Code → "File rules", which lists every environment a V19 Code repository deploys to. Change takes up to 10 protected paths (CODEOWNERS-style globs: `infra/prod/`, `.github/workflows/`, `**/*.pem`; up to 80 characters; a pattern that matches every file, or one with `..`, is refused), up to 10 blocked file types (`exe`, `zip`, `tar.gz`) and the largest file in KB (1 to 102,400). Stored as environment tags `merge:path-block:<pattern>`, `merge:ext-block:<ext>` and `merge:max-file-kb:<n>`; each change is audited `forgejo.file_rules_changed` with the settings before and after.
- **What is checked.** A protected path may not be changed, added, deleted or renamed away from. A blocked type may not be added or changed (deleting one is fine). An added or changed file may not be larger than the limit, measured at the head commit. When the branch deploys to several environments, the rules combine: every path and type, the smallest size.
- **Failing.** A broken rule fails the check (`file_path_protected`, `file_type_blocked`, `file_too_large`) and names the files ("changes a protected path (infra/prod/main.tf)"). More than 300 changed files, a file V19 can't find at the head commit, more than 60 folder reads for sizes, or any failed read fails with `files_unverifiable`; it never passes by default. To change a protected path on purpose, an owner or admin changes the rule first, and that change is in the audit log.
- **How sizes are read.** Gitea's raw file endpoint answers HEAD with 405 and its contents endpoint returns the whole file, so V19 reads the head commit's folder trees (`/git/trees/<sha>`, one folder at a time, cached per check), which carry each file's size. Proven live on a throwaway Gitea 1.25: added, deleted and renamed files, a 300,000-byte file reported as 293 KB.
- **Where it shows.** `v19/merge-check`, the pull request page's merge checklist (Files), the compare page's list of what the branch will need, and every merge from V19 (page, merge queue and merge when ready).
- **Tag editors keep them.** The desktop tag editor (Settings → Environments) and environments as code leave every `merge:` tag out and keep it as stored, so editing tags or applying a file never removes a merge rule. Before this, an environment with a merge rule couldn't have its tags edited in the desktop app at all.

Rules in `lib/integrations/forgejo/fileRules.ts` (pure) and `mergeCheck.ts`; changed files read by `listChangedFileFacts` in `forgejoMergeCheckClient.ts`; setting in `fileRulesServer.ts`, `/api/dashboard/forgejo-connection/file-rules` and `components/cockpit/ForgejoFileRules.tsx`. Tests: `lib/integrations/forgejo/__tests__/fileRules.test.ts`, `fileRulesServer.test.ts`. Demo step `18z3`. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories. No migration.

## Release tags only through V19 (December 9, 2026)

GitHub's tag rulesets decide who may create, move or delete tags that match a pattern. Release tags are what V19 deploys and what auditors trace a release to, so V19 Code goes one step further: release tags can only be made through V19, and only on merged code.

- **Where it is set.** Owners and admins open cockpit Integrations → V19 Code → "Release tags only through V19" and type up to 5 patterns per environment, such as `v*` or `release-*` (tags `merge:release-tags:<pattern>`). Patterns use `*` (any run of characters, `/` included) and `?` (one character) and match the whole tag name, case-sensitive, exactly as the server matches them; regular expressions, braces and brackets are refused. One audit event, `forgejo.release_tag_rule_changed`, carries the patterns before and after.
- **The server enforces it.** For every V19 Code repository that deploys to that environment, V19 adds a tag protection rule on the server for each pattern that lets V19's own account alone create or delete those tags (`forgejo.tag_protection_added`). The server then refuses everyone else, for `git push` and the API, site admins included. Removing a pattern removes V19's own rule for it (`forgejo.tag_protection_removed`) unless another environment still asks for it. V19 never changes or removes a rule someone else made on the server: the panel says when the server also lets other people or teams create those tags, or protects them without V19's account (then V19 can't make them either). Every few minutes the V19 merge check run puts back a rule the server lost; it never removes one.
- **V19 only tags merged code.** V19's tag and release forms make a matching tag only on a commit that is already on the repository's default branch (`release_tag_unmerged` otherwise: merge first, then tag). A release on an existing tag doesn't make a tag and isn't checked. When V19 can't read the rule or compare the commit with the default branch, it makes no new tag at all (`release_tags_unverifiable`). The tag's audit event names the pattern it matched, so every release tag has a person and a time behind it.
- **Proven live** on a throwaway Gitea 1.25: saving `v*` added the server rule (shown as "Only V19 can create or delete v* tags"); V19 tagged `v3.0.0` on `main` and published a release on a new `v3.2.0` from `main`; it refused `v3.1.0` as a tag and as a release on an unmerged branch; it still tagged `try-feature-2` on that branch; a repository admin's `git push` of `v9.9.9` was refused by the server ("Tag v9.9.9 is protected"); removing the pattern removed V19's rule. Server facts found on the way: a site admin isn't exempt from a tag rule that doesn't list them, a rule must name at least one user or team, and `/…/` patterns are regular expressions.

Rules in `lib/integrations/forgejo/releaseTagRule.ts` (pure); server rules, setting and sync in `releaseTagRuleServer.ts` (`listTagProtections`, `createTagProtection`, `deleteTagProtection`, `selfLogin` in `forgejoCodeClient.ts`); tag and release checks in `forgejoReleases.ts`; `/api/dashboard/forgejo-connection/release-tag-rule` and `components/cockpit/ForgejoReleaseTagRule.tsx`; the new release page names the patterns. Tests: `lib/integrations/forgejo/__tests__/releaseTagRule.test.ts`, `releaseTagRuleServer.test.ts` and the release tag cases in `forgejoReleases.test.ts`. Demo step `18z6`. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories. No migration.

## Dependency review before merging (December 9, 2026)

GitHub's dependency review shows what a pull request changes in its lockfiles, and only fails a merge through an Actions workflow someone has to add. Gitea and Forgejo have no dependency review at all. V19 Code enforces it before merging, with no workflow, using the same review V19 already runs on deploy approvals.

- **Where it is set.** Owners and admins open cockpit Integrations → V19 Code → "Dependency review before merging" and switch it on per environment (tag `merge:deps-review`). Under each environment that has it on they choose what every dependency rule does: Blocks the merge, Worth a look or Off (tags `dep-block|warn|off:<rule>`). By default only "Same version, different bytes" blocks. Registries the company uses are the existing `dep-registry:<host>` tags. One audit event, `forgejo.dependency_rule_changed`, carries the setting before and after. The same `dep-*` tags set the dependency review on that environment's deploy approvals, so one policy covers merging and deploying.
- **What is read.** Every npm (`package-lock.json`, `npm-shrinkwrap.json`), Cargo (`Cargo.lock`), Go (`go.mod`) and pip (`requirements*.txt`) lockfile the pull request changes, at its merge base (the commit it branched from) and at its head commit, through the server's raw file endpoint, up to 6 lockfiles of 8 MB each. Comparing with the merge base, not the target branch's tip, means work merged to the target since the branch started is never counted as this pull request's change. Proven live on a throwaway Gitea 1.25: with `main` moved on after the branch was cut, a pull request upgrading `next` 15 → 16 and adding a package from a Git repository failed with "Installs from a Git repository: lib 1.0.0 (package-lock.json)" under `dep-block:git-source`, while the major upgrade and new direct dependency were listed as worth a look.
- **Failing.** A finding whose rule blocks there fails the check (`dependency_blocked`) with its rule, package, version and file. A lockfile V19 could not fetch, too large, not valid UTF-8 or that it could not parse, another kind of lockfile (yarn.lock, pnpm-lock.yaml, poetry.lock …; proven live with a yarn.lock), more than 6 lockfiles, 350 or more changed files, a head that moved or no merge base fails with `dependencies_unverifiable`; it never passes by default. Several environments combine to the strictest action per rule, and a registry counts as the company's only when every one of them lists it.
- **Where it shows.** `v19/merge-check`, the pull request page's merge checklist (Dependencies) and Dependencies card (what blocks, what is worth a look and why, the package changes), the compare page's list of what the branch will need, and every merge from V19 (page, merge queue and merge when ready). With the rule off, the Dependencies card still shows a pull request's lockfile changes with the default policy, for information. Results are kept in memory per merge base, head and policy, except after a failed read.
- **Limits, said plainly.** V19 reads lockfiles, never installs anything and never looks packages up. It does not check for known vulnerabilities (that is still the scanners' job, and the cloud test environment can't reach the OSV database to prove one), and it never says a change's dependencies are safe.

Rules in `lib/integrations/forgejo/dependencyRule.ts` (pure, on top of `lib/depReview`) and `mergeCheck.ts`; lockfiles read by `dependencyEvidenceServer.ts` (`readRawFile` and the pull request's `merge_base` in `forgejoCodeClient.ts`); setting in `dependencyRuleServer.ts`, `/api/dashboard/forgejo-connection/dependency-rule` and `components/cockpit/ForgejoDependencyRule.tsx`. Tests: `lib/integrations/forgejo/__tests__/dependencyRule.test.ts`, `dependencyEvidenceServer.test.ts`. Demo step `18z5`. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories. No migration.

## Secret protection: block credentials in pull requests (December 9, 2026)

GitHub's push protection refuses a push that carries a credential in a known format. Gitea and Forgejo have nothing like it. V19 adds it to pull requests on V19 Code, checked on every commit before merging.

- **Where it is set.** Owners and admins open cockpit Integrations → V19 Code → "Block credentials in pull requests" and switch it on per environment (tag `merge:secrets-block`, audited `forgejo.secret_rule_on|off`). It applies to pull requests into every branch with a deploy rule for that environment.
- **What is looked for.** Provider formats precise enough to block on: AWS access keys, private keys, GitHub, GitLab, Slack, npm, PyPI and Hugging Face tokens, Slack webhook addresses, Stripe live keys, Google API keys, OpenAI and Anthropic keys, SendGrid keys and Azure storage account keys (`lib/integrations/forgejo/secretPatterns.ts`). Documentation samples and placeholders (`…EXAMPLE`, `your_token`, `xxxxxxxx`) are skipped. The looser "password in code" pattern only raises the pull request's risk and never blocks.
- **Every commit, not just the final diff.** V19 reads each commit's diff (merge commits left out, like the commit rules). A credential added in one commit and removed in a later one still fails, because the earlier commit carries it into the branch's history; the fix is to rewrite the branch without it and revoke it. Proven live on a throwaway Gitea 1.25: a token added then replaced by an environment variable two commits later was flagged at its first commit, and an `AKIA…EXAMPLE` line was not.
- **Failing.** A credential fails the check (`secret_in_change`) with its kind, file, line and commit ("GitHub token in src/config.ts:1 (commit 6e2603a)"). 50 or more commits, a commit diff over 3 MB, more than 24 MB of diffs in one check, or any failed read fails with `secrets_unverifiable`; it never passes by default.
- **Allowing one.** On the pull request's Secrets card an owner or admin can press Allow it… on one finding and give a 10–300 character reason (a test value, a key already revoked). The allowance covers that credential on that pull request only, is recorded as `forgejo.secret_allowed` with kind, place, fingerprint and reason, and is shown on the card with who allowed it and why.
- **What V19 keeps.** Never the credential: only its kind, place and a fingerprint (the first 16 hex characters of its SHA-256; for a private key, of its file). Each commit's findings are kept in memory by commit hash, because a commit's diff never changes.
- **Where it shows.** `v19/merge-check`, the pull request page's merge checklist (Secrets) and Secrets card, the compare page's list of what the branch will need, and every merge from V19 (page, merge queue and merge when ready). It never says a change has no secrets: only that no commit adds one in a format V19 looks for.

Rules in `lib/integrations/forgejo/secretRule.ts` and `secretPatterns.ts` (pure) and `mergeCheck.ts`; commits read and allowances recorded by `secretEvidenceServer.ts`; setting in `secretRuleServer.ts`, `/api/dashboard/forgejo-connection/secret-rule` and `components/cockpit/ForgejoSecretRule.tsx`; allowance route `/api/dashboard/forgejo-code/secret-allow`. Tests: `lib/integrations/forgejo/__tests__/secretRule.test.ts`, `secretEvidenceServer.test.ts`, `app/api/dashboard/forgejo-code/__tests__/secretAllowRoute.test.ts`. Demo step `18z4`. V19 Code (Forgejo/Gitea) only; never claim it for GitHub repositories, where GitHub's own push protection applies. No migration.

## Reach on V19 Code changes (December 12)

A merge or deploy approval for a V19 Code repository shows the same "What this touches" picture as a GitHub
one, code lane included: the files between the live commit and the commit under review (read commit by
commit, up to 40 commits) and the Kubernetes, dependency, workflow, Dockerfile, Terraform and Undo reviews,
reading files from the V19 Code server itself. Past 40 commits Reach lists no files and points to the pull
request. See `docs/product/reach.md`.

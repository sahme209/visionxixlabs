# Cover: which repositories and environments are under a rule?

Owner request, 5 December 2026: show V19's core ideas in a new way instead of lists and counts. Round 5
(6 December 2026). This one is branch deploy rules.

## What it shows

Every repository (rows) against every environment (columns). Each meeting point is one ring.

| Part | Meaning | Data |
|---|---|---|
| Ring of nine segments | The nine controls a branch deploy rule can require; a green segment is one every deploy must show | the enabled `BranchEnvironmentPolicy` rows for that repository and environment |
| Number in the ring | How many of the nine are required | the same rule |
| Words under the ring | The branch pattern; "+1" when more rules exist for the pair | `branchPattern` |
| Dotted empty ring, "no rule" | No enabled rule outside production: a deploy there is not checked against branch rules | no enabled row |
| Red ring with a bar, "refuses deploys" | No enabled rule on a production environment: every deploy is refused until one exists | no enabled row, tier production |

The nine controls, clockwise from the top: merged pull request, passing tests, promotion from an earlier
environment, signed commits, an approver who did not write the change, human review of AI agent changes,
change ticket, code owner review, release tag. When a pair has several rules the ring shows the one that
is checked first (lowest priority number). A rule that is switched off counts as no rule.

The sentence on top counts every pair, including ones not drawn: at most ten repositories and six
environments are drawn, and the picture says how many more there are. Nothing is estimated.

Repositories with gaps come first: those whose production refuses deploys, then those with the most
environments that are not checked, then the rest in their usual order.

## Close-up

Click a ring. It opens to the second: when each rule for that pair was created and last changed, the
branches, and each of the nine controls as required or not (with the named checks and the earlier
environment where they are set). Who changed a rule is in the audit log, not on the rule, and the
close-up says so. See `docs/product/close-up.md`.

The button in the close-up is the next step for that exact pair. On a pair without a rule, owners and
admins get "Add a rule here": the form below opens with that repository and environment already chosen
and the cursor in the branch pattern, and the form's own save still decides. Nothing is saved by the
click. On a pair with a rule, and for everyone else, the button is "Go to the rules".

## Where it lives

- **Cockpit, Governance, Environment rules** (`/control/governance`), under "Branch deploy rules", above
  the list of rules. Hidden until the workspace has a repository and an environment, and when the rules
  cannot be read (the list below then says so itself).
- **Desktop, Settings, Environments**, above the list of environments (route `GET /api/desktop/rule-cover`).
  "Go to the rules" in a close-up opens that environment's Configure panel, where its rules are, and
  "Add a rule here" opens it with the repository already chosen. It reads
  again after a rule is added or removed. It draws nothing when the read fails; the list below reports
  its own failures.

## Code

- `lib/releaseops/ruleCover.ts`: `buildRuleCover` (pure layout and counts), `cvCloseUp`.
- `lib/releaseops/ruleCoverRender.ts`, `ruleCover.css` (`.cv-*`).
- `lib/releaseops/ruleCoverRead.ts`: the read (repositories, environments, rules).
- `components/cockpit/RuleCover.tsx`, `desktop/src/components/RuleCover.tsx`: width and selection.
- `app/api/desktop/rule-cover/route.ts`, `desktopClient.ruleCover()`.
- Tests: `lib/releaseops/__tests__/ruleCover.test.ts` with `ruleCoverFixtures.ts`.

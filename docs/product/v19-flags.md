# V19 Flags

_December 6, 2026. Status: built, sits beside the LaunchDarkly and Unleash integrations, not promoted._

V19 Flags is V19's own feature-flag service. Apps read flags through OpenFeature. Changing what a flag serves in an environment is a governed production change, not a toggle.

## Why it exists

Flags are a common way production changes skip governance. A flag flip in LaunchDarkly or Unleash never passes a CAB, a freeze or a staged rollout, and changes that skip the pipeline have caused large outages. V19 already governs non-code changes through the universal change intake (`lib/changes/changeIntake.ts`, `POST /api/v1/changes`). V19 Flags is a flag service built on that intake, so a flip gets the same gates as a deployment without extra setup.

The LaunchDarkly and Unleash integrations stay the default and keep working. V19 Flags is the option for teams that want flags and governance in one place. It is not on the website or in sign-up yet.

## How a change works

1. A person with the owner, admin or operator role, or a `flags:flip` API key acting as its owner, asks to change a flag in one environment. They choose on or off, the variant, the rollout steps (for example 10% → 50% → 100%, 15 minutes apart), an optional start time and a reason.
2. V19 hashes what the environment will serve and the plan (`flipContent` in `lib/flags/v19/flagKernel.ts`). Each step is submitted to the change intake as a `feature_flag` change for the target `flag:<key>`, with the step's share as its blast radius. Every gate that applies to a deployment applies here: archived tenant, change window and freeze, change-ticket rule, the environment's approval rule raised by risk, and staged rollout (production's first step is at most 10% and each step must bake 15 minutes unless the environment's tags say otherwise).
3. The environment serves the new state only after a step is applied (`recordOutcome`), which checks the gates again. If a freeze starts after approval, the freeze wins.
4. One approval covers every step of the plan it was given for. The first step claims it, and later steps continue it (`continuesApprovalId` in the intake). A continued step must have the same content hash, environment and requester, and must run within the approval's validity window. Later steps still check freezes and change windows. If one is closed, the step waits (`holdReason`) and does not fail.
5. Turning a flag off returns it to its earlier off state (each flag's off state is recorded as applied when the flag is created). A freeze therefore doesn't stop turning a flag off, but the environment's approval rule still applies. Turning a flag on includes the request id in its content, so a halted attempt doesn't block a later, fixed one.
6. Every step, refusal and return appears in Changes and in the audit log: `flag.created`, `flag.change_requested`, `flag.step_applied`, `flag.change_blocked`, `flag.change_canceled`, `flag.auto_reverted` and `flag.health_signal`.

The 5-minute run (`/api/cron/v19-flags`) starts scheduled changes, applies steps once their approval arrives, and takes the next step when its time is up.

## Automatic revert

A flag change with automatic revert on is watched while it rolls out and for an hour after its last step. Two things can turn it back:

**V19 Watch (built in).** Every 5 minutes, after advancing rollouts, `/api/cron/v19-flags` judges each watched flag change on the V19 Watch services in its environment (`lib/flags/v19/watchBridge.ts`, pure rules in `lib/flags/v19/flagHealth.ts`). A flag change is not a release, so it is judged on each service's check runs and V19 Hosting traffic since its first step (`startedAt`), compared with the 24 hours before, using Watch's own release-health rules. It only blames the flag when that is fair:

- a deployment that went live in the environment after the flag change started is Watch's to judge and roll back, so that service is skipped;
- a service that was already failing before the flag change started is skipped;
- only `failing` reverts; `degraded` or "not enough data yet" never does.

Environments with no Watch service are not judged by V19; there the signal has to come from your own monitoring.

**Your monitoring.** `handleHealthSignal` in `lib/flags/v19/watchHook.ts`, reached through `POST /api/v1/flags/signals`, takes an `unhealthy` verdict for a whole environment and acts on every watched flag change there.

Either way, for each flag change it:

- restores the previous served state,
- marks the step that ran as `halted`, so that change can't widen again,
- records the return as an applied governed change by `system:v19-flags`,
- sends `change.halted`.

The revert needs no approval because it only restores content that was already approved and running.

The revert reason names who decided ("V19 Watch: Checkout API: 2 checks have failed the last two runs.") and shows on the Flags page and in Changes.

## Serving flags (OpenFeature)

- OFREP v1: `POST /ofrep/v1/evaluate/flags/{key}` for a single flag and `POST /ofrep/v1/evaluate/flags` for bulk evaluation (bulk supports `ETag` / `If-None-Match` → 304). Auth is a `flags:read` key sent as a bearer token or in `X-API-Key`. The environment comes from the `X-V19-Environment` header.
- TypeScript: `V19FlagsProvider` in `sdk/typescript/visionxixlabs.ts`. It has no dependencies and fits the OpenFeature server Provider interface.
- Other languages: use their OpenFeature OFREP provider.
- Evaluation: an off flag returns `DISABLED`, a flag at 100% returns `STATIC`, and a partial rollout returns `SPLIT`. A split is a stable sha256 bucket of the flag key and the targeting key. Widening from 10% to 50% keeps the first 10%. A partial rollout without a `targetingKey` returns `TARGETING_KEY_MISSING`, so the app uses its code default instead of V19 guessing.

## Where it lives

- Cockpit: Delivery → Flags (`/control/flags`, `components/cockpit/FlagsPanel.tsx`). Changes are also listed in Changes.
- API: `GET /api/v1/flags` (`flags:read`), `POST /api/v1/flags/flips` and `POST /api/v1/flags/signals` (`flags:flip`), with SDK methods in TypeScript, Python, Go and Swift.
- Data: `V19Flag`, `V19FlagState`, `V19FlagFlip` (migration `20261206130000_v19_flags`).
- Desktop app: Changes → Flags (`desktop/src/components/FlagsSection.tsx`, `GET/POST /api/desktop/flags`, the same `lib/flags/v19/flagsHttp.ts`). Turn on or off per environment, schedule, stop a rollout, see recent changes. The session must be able to deploy (`deploy:execute`) and the person must be an owner, admin or operator. Creating flags stays in the cockpit, linked from the tab.

## What the screens show first

Both Flags screens (cockpit and desktop) read the same pure rule, `lib/flags/v19/flagAttention.ts`:

- **Needs you** at the top: a change waiting for a second person's approval, a flag V19 turned back off, or a change that was refused. A revert or refusal stays here for 24 hours, then goes quiet. "Show" jumps to the flag.
- Flags are ordered: needs you, then moving on their own (rolling out, paused by a freeze, scheduled), then quiet ones. Each flag that isn't quiet has one plain sentence, such as "Rolling out in Production: 50% now, next step in 12 min."
- Each environment with a change in flight shows its rollout as steps (10% · 50% · 100%) with the step serving now lit.
- While anything is in flight the screen re-reads itself every 30 seconds (the cockpit only while the tab is visible), so nothing stale stays on screen.

## Who gets it (audience)

A change that turns a flag on can name an audience (`targeting` on the flip; "Who gets it" in the cockpit and desktop forms, and "Who gets it…" on a flag that is already on). Rules in `lib/flags/v19/flagTargeting.ts` (pure):

- **Never for** these keys (`exclude`, up to 200): always the off variant. Wins over everything else.
- **Always for** these keys (`include`, up to 200): the on variant at any rollout step, even 10%.
- **Only where** attribute rules (up to 5, all must match): `in`, `not_in`, `starts_with`, `ends_with` against a context attribute (text, number or true/false compared as text). A missing attribute matches only `not_in`. Everyone else in this group then goes through the rollout percentage.
- Answers decided by the audience carry reason `TARGETING_MATCH`; keys are the OpenFeature `targetingKey`.

The audience is part of the change's content hash, so it is approved, audited, staged and reverted with the rest of the change. Turning a flag off ignores the audience (off content is unchanged, so turning off is still a return to the earlier off state). Automatic revert and the rollback note restore the earlier audience too. Changing the audience of a flag that is on is a new governed change ("Who gets it…", rollout "Everyone at once"). The forms edit one rule; more come from the API.

Migration `20261212100000_v19_flags_targeting` adds `targeting` to `V19FlagState` and `V19FlagFlip` and must be applied to production with the deploy. Before it is applied, serving keeps working (no audience), but reading and changing flags fails.

## Limits in this version

- The cockpit creates only on/off flags. String and number flags can be created through the HTTP API (`action: "create"` with `type` and `variants`).
- Audiences are lists and simple rules. There are no reusable segments and no percentage per rule yet.
- Emergency bypass is not offered for flag changes. Turning a flag off is already the fast path.
- The public guide is `/docs/flags`.

## Proof

`lib/flags/v19/__tests__/flags.e2e.test.ts` runs against a real PostgreSQL database with the real intake, approvals and freeze rules. Set `V19_FLAGS_E2E_DATABASE_URL` to run it. It checks:

- A flag created off everywhere.
- A development flip applied at once.
- A production flip that waits for a second person, with self-approval refused.
- About 10% of 4,000 users at the first step, then 50% with no new approval and every first-step user kept.
- A freeze that holds the next step.
- An unhealthy signal that reverts the flag and halts the change.
- Turning off allowed during a freeze while turning on is refused.
- A scheduled change that starts on time.

See also [What a rollback won't undo](rollback-config.md): the desktop rollback confirm lists secrets and flags changed since the target release and can ask to put them back.

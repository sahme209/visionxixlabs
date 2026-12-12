# Preview window: look at a release before you approve it

Last reviewed: 2026-12-12

## Why it exists

An approver is asked to sign off a change they have usually not seen. They read a diff and a green check, then open the staging site in their own browser, in another window, with no proof that the address they looked at was running the commit they were asked about, and no record that they looked at all. After a bad release, "did anyone look at this before it went out?" has no answer. Auditors ask the same question and get a ticket comment.

The preview window answers it inside the approval:

1. On a waiting deploy approval in the desktop app, **See it running** opens the workspace's own staging, preview or release address in a separate V19 window.
2. Before it opens, V19 says whether that address is **serving the commit under review**, a different commit, or a build V19 cannot know (it does not deploy that address).
3. When the window closes, the look is **recorded on the approval**: who, which address, how long, which pages (by path), the commit that was live, and anything the window refused. If the workspace chose to keep pictures, a picture of each page is kept with it.
4. The looks on a commit, and their pictures, go into that commit's **release evidence pack**, so an auditor can check them offline.
5. The V19 Agent can use the same window to **check a deploy it started**, under the admin's App control setting, and its visits are marked as the Agent's.

The same gap exists in two more places, and the window closes it there too (December 6, round 3):

6. **Pull requests.** A reviewer merges a change they have only read. On a pull request in the desktop app, and on a merge approval, **See it running** opens that pull request's own preview (or the repository's other registered addresses) and records the look on the pull request, against the commit GitHub reports as its head.
7. **Agent gateway requests.** An AI agent asks to change an environment, and afterwards reports "succeeded". That report is the agent's own word. Before deciding, an approver can open the environment the agent wants to change; after the agent reports, anyone can open it again, and V19 records **when** each look happened: before the decision, after it was approved, or after the agent reported its result.

It is not a browser. It has no address bar, opens nothing but the workspace's registered addresses, and keeps nothing between visits. Chrome can show a page; it cannot say which build the page is, and it leaves no evidence on the change.

## Where it lives

| Who | Where | What |
|---|---|---|
| Approver, requester | Desktop app → Deployments → Approvals | **See it running** on each waiting deploy approval and merge approval; the visits already recorded on it (by anyone) are listed under the request. Requesters see the same list on "Your approval requests". |
| Reviewer | Desktop app → Repositories → Pull requests → a pull request | A **See it running** box beside the merge check, shown only when the workspace has a registered address for that repository or someone already looked. After a merge it lists the looks and offers nothing to open. |
| Approver of an agent's request | Desktop app → Deployments → Approvals → "Releases and agent requests waiting for you" | **See it running** on a request that names one of the workspace's environments, offering only that environment's addresses. |
| Anyone checking an agent's work | Desktop app → Deployments → Approvals → **Agent changes to check** | Requests approved in the last 24 hours that name an environment, with what the agent reported and who looked when. Listed only when there is an address to open or a look to show. |
| Reviewer in the cockpit | Cockpit → Code → a GitHub pull request; Cockpit → Agent gateway | "Seen running" lists the looks recorded on that pull request or request. The window itself is desktop-only. |
| Owner, admin | Cockpit → Governance → **Preview window** | Switch the window on or off for the workspace, choose whether pictures of pages are kept, add or remove hosts V19 does not deploy, see every registered address with where it comes from, and recent visits with their pictures. |
| Auditor | Cockpit → Audit & security → Evidence for auditors → Export release evidence (desktop: Settings → Audit → Release evidence pack) | The looks recorded on the commit and their pictures, inside the signed pack. |
| Approver in the cockpit | Cockpit → Governance → waiting deploy approvals | The recorded visits appear under each waiting approval. |
| Agent | Desktop app → Agent (App control on) | A `preview` step in an app run. |

What leads into it: a deploy approval, a pull request waiting to merge, or an agent's request. What it leads to: the approve, merge or reject decision, with the visit already attached, and later the release evidence pack for that commit.

## What it will open

Only addresses the workspace registered:

- **V19 Hosting** apps: their domains and the address V19 gives each app.
- **V19 Hosting pull request previews**.
- **V19 Watch** checks: the host of each enabled check.
- **Hosts an owner or admin added** in the cockpit (up to 25), for staging or release addresses V19 does not deploy.

Rules, applied in the app and again by the native window on every navigation:

- https only, standard port only, no user name or password in the address.
- A host must be a plain DNS name. IP addresses, `localhost`, `.local` names and wildcards are never registered.
- A sub-domain of a registered host is a different host and is refused.
- Links to anything else, new windows, pop-ups and downloads are refused and counted on the visit ("the window refused 2 attempts to leave the registered addresses").
- The window uses a throwaway profile: no saved passwords, no autofill, no cookies kept after it closes. To look at a page behind a sign-in, the reviewer signs in to their own staging site each time.
- The window has no access to the desktop app's native commands or stored credentials.

For one approval, the list offers the addresses of that change's repository, the ones serving the commit first, then addresses with no repository (Watch checks and added hosts). Another repository's addresses are left out.

For a pull request, the list offers that pull request's own preview first, then the same repository's other addresses. Addresses V19 knows no repository for are left out, and the server refuses a visit that names a pull request but an address of another repository.

For an agent's request, the list offers only the addresses of the environment the request names. A request that names no workspace environment gets no button, and the server refuses a visit at an address of any other environment.

One look is for one thing. A visit that names two of an approval, a pull request and an agent's request is refused.

## What is recorded

One visit per look, stored as `PreviewVisit` and written to the audit log (`preview.visit_recorded`, or `preview.agent_visit_recorded` for the Agent):

- who looked, and whether it was the Agent acting for them
- the host, start, end and duration
- the pages, **by path only** (no query strings, no fragments, no page content), with page titles
- the commit V19 Hosting reported live on that address, the commit under review, and whether they match
- whether the build changed between opening the window and recording the visit
- each navigation the window refused (host and reason)
- for the Agent: the status the address answered to a plain request, how long it took, and a SHA-256 fingerprint of the page

- what the look was for: the approval, the pull request (repository and number), or the agent's request
- for a pull request, the commit under review is the pull request's head **as GitHub reports it when the visit is recorded**, read by the server with the workspace's own GitHub connection. The desktop app's own claim is not used. If GitHub cannot be asked, the commit is recorded as not known
- for an agent's request, when the look happened relative to the request (before the decision, after it was approved, after the agent reported its result), worked out from the request's own timestamps

A visit with no finished page load is not recorded, because nothing was seen.

A visit is evidence only. An approval never requires one, and looking never approves. Changing the setting is audited as `preview.setting_changed`.

## How the looks are shown

Wherever looks are listed (an approval, a pull request, an agent's request) V19 says them as **one line first**, with each look one press away:

- "Seen running by Dana and you, 4 min ago, serving this commit." Only people whose look saw the commit under review are named there.
- "Looked at by Dana, 4 min ago, but V19 cannot say the address was serving this commit." (or "but the address was not serving this commit") when no look could confirm the commit.
- "Nobody has seen the latest commit running. The 1 look was at an earlier commit." on a pull request that was pushed to after the look. A look taken before the latest push is listed as "at the earlier commit abc1234" and is never counted as a look at the current commit.
- "Nobody has seen this running yet." beside See it running, only where there is an address to open. It is a fact, not a warning: nothing requires a look.

The line is worked out from the recorded looks each time it is shown (`lookSummary` in `lib/preview/previewKernel.ts`), so a new push or a new look changes it at once.

**Your look as your reason.** Every decision needs a short reason. When you have looked yourself, at the commit under review, on an address that was not serving something else, the approval offers "Saw it running on staging.acme.com, serving this commit" as a ready reason (a chip on a deploy or merge approval, "Use your look as the reason" on an agent's request). Pressing it fills the reason box and nothing else: you still press Approve or Reject, and the reason is recorded like any typed one. It is never offered for someone else's look, the Agent's check, a look at an earlier commit, or an address that was serving a different commit.

**Agent changes to check** lists what needs eyes first: a result the agent reported as not succeeded, then changes nobody has seen running, then the rest.

**In the cockpit.** Governance → Preview window → "What has been seen running" lists the workspace's looks by what they were for, newest first: one line per approval, pull request or Agent gateway request (for example "Pull request #7 in acme/web" and under it "Seen running by Lee, 3 min ago, serving this commit."), with every look, its pages and its pictures one press away (`groupLooksBySubject`). A pull request there is compared with the newest commit anyone looked at, so a look before a later push is counted as an earlier one. The dot is green when a look saw the commit, amber only when the address was serving something else, and grey when V19 cannot know. The Agent gateway page says each request's looks the same way, and each look keeps when it happened against the decision (before it, after it was approved, after the agent reported). A look at an agent's request records that someone opened that environment's address, never what the agent changed.

**On the pull request lists.** Desktop Repositories → Pull requests and cockpit Code (GitHub) carry the same fact in a few words under each open pull request someone has looked at (`LookSummary.short`: "Dana and you saw this commit running, 4 min ago.", "Dana looked 5 min ago, but it was serving another commit.", "Lee looked 5 min ago, but V19 can't say which commit it was serving.", "Only seen at an earlier commit, by Dana, 2 h ago."), people first so a row reads at a glance, coloured by `lookTone`: green only for a look at its current head, amber only when the address was serving something else, grey otherwise. The looks for the whole list come from one query (`listPreviewVisitsForPulls`, the same rows the pull request page counts) and are summarised for the reader on the server, so "you" means the person reading. A pull request nobody has looked at shows nothing on the list: "Nobody has seen this running yet." stays on the pull request page, beside the button to look. If the looks can't be read, the list still shows without them.

## Look at phone size

Most pages break on a phone first. Tick "Phone size" beside "See it running" and the same governed window opens at a phone's width (390 by 844 points), with every rule above unchanged: registered addresses only, no downloads, no new windows, nothing kept.

- The window title and the open-preview line say "phone size", and the recorded look says it too ("Dana looked at staging.acme.com at phone size for 2 min").
- The size is kept with the look (`PreviewVisit.size`, "phone"; empty for the normal window), is in the audit entry and in the release evidence pack (the look's `size`, "in the phone-size preview window" in the timeline, and a `size` column in `previews.csv`).
- It is the page in a narrow desktop window, not a real phone, a phone browser or a touch screen. V19 never says a look at phone size shows how the page behaves on any particular phone.
- Before the migration `20261212120000_preview_look_size` is applied, phone-size looks are still recorded, without their size.

## Say what you checked

A path list says where someone went, not what they made sure of. After a look, the person can add a short note in their own words ("checkout totals with tax, the mobile menu"), like a reviewer's comment on a preview:

- Right after Done looking, the desktop asks "What did you check?" with the box already open. It is optional: closing it records nothing more.
- Later, "Say what you checked" (or "Change your note") sits under your own look for a day after it ended. Only the person who looked can write or change it; the Agent's checks and other people's looks have no box.
- A note is at most 280 characters, kept on one line. A note that looks like a password, key or token is refused ("Notes are kept as evidence, so leave it out"), because notes go into the audit log and the evidence pack.
- Saving or removing a note is audited as `preview.note_recorded` with the words before and after.
- The note shows under the look everywhere looks are listed ("Dana checked: the mobile menu"), in the desktop and in the cockpit (Governance → Preview window, the pull request page and the Agent gateway page).
- When you use your look as your reason, the note comes with it: "Saw it running on staging.acme.com, serving this commit. Checked: checkout totals with tax". You can still edit the reason before deciding.
- In the release evidence pack the look carries `note`, the timeline line ends "; checked: …" and `previews.csv` has a `note` column. A look with no note has no `note` field, so packs without notes are unchanged.

A note is the person's own account of what they checked. V19 records it; it never checks it, and it never makes a look required.

## Pictures of the pages

A list of paths says where someone went. A picture says what they saw. An owner or admin can switch on **Keep pictures** in cockpit → Governance → Preview window. It is **off by default**, because a staging page can show customer data and a workspace should decide that on purpose.

When it is on:

- The person is told before the window opens ("Your workspace keeps a picture of each page you open here, with your visit") and again while it is open.
- The desktop app takes one picture of each different page, about a second after it loads, up to **6 per visit**. It is a picture of the preview window's own page, taken by the window itself. It is not a screen capture: nothing else on the screen can be in it.
- The picture is taken only while the window is on a registered address. The native code checks the address again before every picture.
- Each picture is shrunk to a JPEG (longest side 1440 px, at most 400 KB) and sent after the visit is recorded. The server accepts it only from the person whose visit it is, only for a page that visit recorded, and only within 10 minutes of the visit.
- The server computes the SHA-256 of each picture and writes it to the audit log (`preview.screenshot_recorded`). The audit log holds the fingerprint, never the picture.
- Pictures show under the visit in the desktop app ("Show 3 pictures") and in the cockpit, to members of the workspace only.
- If a picture cannot be taken or saved, the visit is still recorded and the person is told how many pictures were lost.

Switching pictures off stops new ones. Pictures already kept stay with their visits.

## In the release evidence pack

The release evidence pack for a commit (format `v19.release-evidence/v3`) now lists every look recorded on that commit's approvals: who, when, how long, the address, the pages, whether the address was serving that commit, refused navigations, and for each picture its file name and SHA-256. The zip carries the pictures themselves under `previews/` (up to 60) and a `previews.csv`. The pack's digest covers the picture fingerprints, so `verify-evidence.mjs` checks every picture in the folder against the signed pack and says so.

Looks opened from a pull request are stored against that pull request's head commit, so they are in the pack for that commit. If the pull request was squashed or rebased on merge, the merged commit is a different commit and those looks stay on the pull request, not in the merged commit's pack. Looks at an agent's request are not tied to a commit: they are on the request and in the audit log, not in a release pack.

A commit nobody looked at is **not** listed as a gap: looking is optional. A look that saw a **different commit** than the one under review, or whose build changed during the look, is listed as a gap, because that evidence is weaker than it seems.

## The Agent

With App control on (**AI agents** in the cockpit: off, ask each time, or automatic), the Agent may add a step `{"action":"preview","host":…,"path":…,"expect":…}` to an app run. The host must be one of the registered addresses at that moment; a plan naming any other host is refused before it reaches the person. In "ask" mode the person confirms the run first, and the step reads "Open staging.acme.com in the preview window".

The step opens the window while the person watches, waits for the page, asks the address directly what it answers (no cookies, redirects not followed), looks for the expected text if one was given, records the visit and closes the window. The result comes back to the Agent as the app run's outcome, for example: "Preview staging.acme.com/health: loaded, answered 200 in 42 ms, contains "ok", serving a1b2c3d. Visit recorded." An error status, a page that does not load, or missing expected text fails the step. The Agent cannot click or type inside the previewed page.

An Agent visit is accepted only for an app run that the same person started.

## Honest limits

- **Pictures are new on macOS and Windows.** Each system takes the picture its own way (WebKit on macOS, WebView2 on Windows, WebKitGTK on Linux). The Linux path was run and checked end to end before release; the macOS and Windows paths compile and pass their checks in CI but were first exercised on real machines by the release itself. If a picture cannot be taken, the visit is recorded without it and says so.
- **A picture shows the visible part of the page**, not the whole scroll length, and only pages a person stayed on for about a second.
- **The Agent's pictures** are taken the same way during its `preview` step; the Agent never sees them, only the count.
- **Build match needs V19 Hosting.** For Watch checks and added hosts V19 says "Build not known to V19" instead of guessing.
- **Single-page apps**: route changes are followed by reading the window's address once a second, so a page opened and left within a second may be missed.
- The page trail is reported by the desktop app. It is bounded and cleaned by the server, and the host and build are checked by the server, but the list of paths is the app's own account.
- **A look at an agent's request shows the environment, not the agent's change.** V19 records that a person opened that environment's address and when; it does not prove the page they saw was produced by that request. For addresses V19 Hosting deploys, the visit still records the live commit.
- **Pull request looks work for GitHub repositories today.** The head commit is read from GitHub. A merge approval from V19 Code gets the window through the approval itself (the approval carries the exact commit), but the V19 Code pull request page is in the cockpit, where there is no window.
- **"Agent changes to check" covers the last 24 hours** and at most ten requests. Older requests keep their looks on the cockpit Agent gateway page.
- Desktop app only. The cockpit shows the setting and the evidence.

## For engineers

- Pure rules: `lib/preview/previewKernel.ts`. Storage and audit: `lib/preview/previewStore.ts`.
- Subjects (round 3): `PreviewVisitInput.pullRequest` / `gatewayRequestId`, `cleanPreviewRepository`, `sameRepository`, `gatewayLookPhase` in the kernel; `lib/preview/previewPullHead.ts` reads the pull request head; `listPreviewVisitsForPull` and `listPreviewVisitsForGatewayRequests` in the store. `GET /api/desktop/gateway-requests` returns `requests[].visits` and `toCheck`; the desktop and cockpit pull request routes return `previewVisits`. Desktop: `PreviewLook` and `subjectCandidates` in `PreviewBeforeApproval.tsx`, used by `DeployApprovalsPanel.tsx` and `pulls/PullRequestsPanel.tsx`. Migration `20261206180000_preview_subjects` (`PreviewVisit.pullRequestNumber`, `gatewayRequestId`); until it is applied earlier visits still list and a pull request or agent-request look answers "not saved yet".
- Routes: `GET /api/desktop/preview`, `POST /api/desktop/preview/visits`, `POST /api/desktop/preview/visits/{id}/screenshots`, `GET /api/desktop/preview/visits/{id}/screenshots/{position}`, `GET|PUT /api/control/preview`, `GET /api/control/preview/screenshot`.
- Native window: `desktop/src-tauri/src/preview.rs` (commands `preview_open`, `preview_navigate`, `preview_close`, `preview_probe`, `preview_capture`). The window label `preview` is in no capability file. Per-system capture: `desktop/src-tauri/src/preview_capture.rs`; shrinking to JPEG: `desktop/src/lib/previewShot.ts`.
- Desktop: `desktop/src/lib/previewWindow.ts`, `desktop/src/components/deploy/PreviewBeforeApproval.tsx`.
- Cockpit: `components/cockpit/PreviewWindowPanel.tsx`.
- Agent: the `preview` step in `lib/axiom/agentRuntime/appControl.ts`, host check in `decisionLoop.ts`, runner hook in `desktop/src/lib/appControlRunner.ts`.
- Migration: `20261206150000_preview_window` (`WorkspacePreviewPolicy`, `PreviewVisit`). Until it is applied the window still works with the default setting; recording a visit answers "not saved yet".
- Pictures: migration `20261206170000_preview_screenshots` (`WorkspacePreviewPolicy.screenshots`, `PreviewScreenshot`). Until it is applied the setting reads as off.
- Evidence pack: `lib/releaseops/releaseEvidencePack.ts` (`previewVisits`), `evidencePackFiles.ts` (`previews.csv`, `previews/`, verifier), `releaseEvidenceService.ts`.

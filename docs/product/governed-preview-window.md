# Preview window: look at a release before you approve it

Last reviewed: 2026-12-06

## Why it exists

An approver is asked to sign off a change they have usually not seen. They read a diff and a green check, then open the staging site in their own browser, in another window, with no proof that the address they looked at was running the commit they were asked about, and no record that they looked at all. After a bad release, "did anyone look at this before it went out?" has no answer. Auditors ask the same question and get a ticket comment.

The preview window answers it inside the approval:

1. On a waiting deploy approval in the desktop app, **See it running** opens the workspace's own staging, preview or release address in a separate V19 window.
2. Before it opens, V19 says whether that address is **serving the commit under review**, a different commit, or a build V19 cannot know (it does not deploy that address).
3. When the window closes, the look is **recorded on the approval**: who, which address, how long, which pages (by path), the commit that was live, and anything the window refused. If the workspace chose to keep pictures, a picture of each page is kept with it.
4. The looks on a commit, and their pictures, go into that commit's **release evidence pack**, so an auditor can check them offline.
5. The V19 Agent can use the same window to **check a deploy it started**, under the admin's App control setting, and its visits are marked as the Agent's.

It is not a browser. It has no address bar, opens nothing but the workspace's registered addresses, and keeps nothing between visits. Chrome can show a page; it cannot say which build the page is, and it leaves no evidence on the change.

## Where it lives

| Who | Where | What |
|---|---|---|
| Approver, requester | Desktop app → Deployments → Approvals | **See it running** on each waiting deploy approval; the visits already recorded on it (by anyone) are listed under the request. Requesters see the same list on "Your approval requests". |
| Owner, admin | Cockpit → Governance → **Preview window** | Switch the window on or off for the workspace, choose whether pictures of pages are kept, add or remove hosts V19 does not deploy, see every registered address with where it comes from, and recent visits with their pictures. |
| Auditor | Cockpit → Audit & security → Evidence for auditors → Export release evidence (desktop: Settings → Audit → Release evidence pack) | The looks recorded on the commit and their pictures, inside the signed pack. |
| Approver in the cockpit | Cockpit → Governance → waiting deploy approvals | The recorded visits appear under each waiting approval. |
| Agent | Desktop app → Agent (App control on) | A `preview` step in an app run. |

What leads into it: a deploy approval. What it leads to: the approve or reject decision, with the visit already attached, and later the release evidence pack for that commit.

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

## What is recorded

One visit per look, stored as `PreviewVisit` and written to the audit log (`preview.visit_recorded`, or `preview.agent_visit_recorded` for the Agent):

- who looked, and whether it was the Agent acting for them
- the host, start, end and duration
- the pages, **by path only** (no query strings, no fragments, no page content), with page titles
- the commit V19 Hosting reported live on that address, the commit under review, and whether they match
- whether the build changed between opening the window and recording the visit
- each navigation the window refused (host and reason)
- for the Agent: the status the address answered to a plain request, how long it took, and a SHA-256 fingerprint of the page

A visit with no finished page load is not recorded, because nothing was seen.

A visit is evidence only. An approval never requires one, and looking never approves. Changing the setting is audited as `preview.setting_changed`.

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
- Desktop app only. The cockpit shows the setting and the evidence.

## For engineers

- Pure rules: `lib/preview/previewKernel.ts`. Storage and audit: `lib/preview/previewStore.ts`.
- Routes: `GET /api/desktop/preview`, `POST /api/desktop/preview/visits`, `POST /api/desktop/preview/visits/{id}/screenshots`, `GET /api/desktop/preview/visits/{id}/screenshots/{position}`, `GET|PUT /api/control/preview`, `GET /api/control/preview/screenshot`.
- Native window: `desktop/src-tauri/src/preview.rs` (commands `preview_open`, `preview_navigate`, `preview_close`, `preview_probe`, `preview_capture`). The window label `preview` is in no capability file. Per-system capture: `desktop/src-tauri/src/preview_capture.rs`; shrinking to JPEG: `desktop/src/lib/previewShot.ts`.
- Desktop: `desktop/src/lib/previewWindow.ts`, `desktop/src/components/deploy/PreviewBeforeApproval.tsx`.
- Cockpit: `components/cockpit/PreviewWindowPanel.tsx`.
- Agent: the `preview` step in `lib/axiom/agentRuntime/appControl.ts`, host check in `decisionLoop.ts`, runner hook in `desktop/src/lib/appControlRunner.ts`.
- Migration: `20261206150000_preview_window` (`WorkspacePreviewPolicy`, `PreviewVisit`). Until it is applied the window still works with the default setting; recording a visit answers "not saved yet".
- Pictures: migration `20261206170000_preview_screenshots` (`WorkspacePreviewPolicy.screenshots`, `PreviewScreenshot`). Until it is applied the setting reads as off.
- Evidence pack: `lib/releaseops/releaseEvidencePack.ts` (`previewVisits`), `evidencePackFiles.ts` (`previews.csv`, `previews/`, verifier), `releaseEvidenceService.ts`.

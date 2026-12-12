import type { Metadata } from "next";
import Link from "next/link";
import { Callout, DocFigure, DocFooterNav, DocHeader, DocSection } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
 title: "Run tests on your own server — V19 Documentation",
 description: "V19 Runner tests a repository's commits on a server you rent, posts the result on GitHub as v19/tests, and shows the time next to GitHub Actions for the same commit.",
 alternates: { canonical: "/docs/runners" },
};

const M = "/docs/whats-new/2026-12-05";

export default function RunnersDocsPage() {
 return <>
  <DocHeader kicker="Configure delivery" title="Run tests on your own server."
   summary="V19 Runner runs a repository's tests on a server you rent instead of GitHub Actions. GitHub keeps storing the code. V19 picks the commits to test, the runner tests them in a locked-down container, and V19 posts the result on GitHub as the commit status v19/tests. Nothing runs until an owner or admin switches a server on." />

  <DocSection id="set-up" kicker="01" title="Set it up">
   <ol className="list-decimal space-y-2 pl-5 text-zinc-300">
    <li>Add a server under <Link href="/control/hosting">Cockpit → Hosting → Add server</Link>. For a machine that only runs tests, add <code>--runner-only</code> to the install command it shows. That mode starts no web server and opens no ports.</li>
    <li>Open <Link href="/control/runners">Cockpit → Runners</Link>, set the CPUs and memory test jobs may use on that server, and choose <strong>Run test jobs here</strong>. Only owners and admins can do this; <strong>Stop running test jobs</strong> switches it off again.</li>
    <li>Add <code>.v19/ci.json</code> to the repository and push a commit.</li>
   </ol>
   <pre className="overflow-x-auto rounded-lg border border-white/10 bg-black p-4 text-xs text-zinc-300">{`{
  "image": "node:24-bookworm",
  "timeoutMinutes": 45,
  "packages": ["jq"],
  "steps": [
    { "name": "Install dependencies", "run": "npm ci", "timeoutMinutes": 15 },
    { "name": "Test", "run": "npm test" }
  ]
}`}</pre>
   <ul className="list-disc space-y-1 pl-5 text-zinc-400">
    <li><code>image</code> must be an official Node.js image on Debian, such as <code>node:24</code> or <code>node:24-bookworm-slim</code>, optionally pinned with <code>@sha256:</code>. Alpine images are refused.</li>
    <li>Up to 20 steps. Each step has its own timeout of at most 60 minutes, and no step runs longer than the job&apos;s <code>timeoutMinutes</code>.</li>
    <li><code>packages</code> lists up to 20 Debian packages installed before the first step. The Node.js image already has <code>git</code>, <code>curl</code>, <code>gpg</code> and <code>openssl</code>; list anything else your tests call.</li>
    <li><code>env</code> holds plain settings only. Secrets aren&apos;t supported, so don&apos;t put them in the file.</li>
   </ul>
  </DocSection>

  <DocSection id="which-commits" kicker="02" title="Which commits run">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>Every new head of a pull request from a branch of the same repository (opened, reopened, new commits, marked ready).</li>
    <li>Every push to the default branch.</li>
    <li>Pull requests from forks never run on your server.</li>
    <li>Each commit is tested once. If <code>.v19/ci.json</code> is invalid, V19 records a failed job and the status on GitHub says why.</li>
   </ul>
   <p>The V19 merge check counts <code>v19/tests</code> like any other test, so a failing run blocks the merge in V19. Once you add <code>v19/tests</code> as a required check in your branch protection, it blocks the merge on github.com too. If the V19 GitHub App hasn&apos;t been granted <strong>Commit statuses: read and write</strong>, jobs still run and show in V19, marked &quot;not shown on GitHub yet&quot;.</p>
  </DocSection>

  <DocSection id="runners-page" kicker="03" title="Jobs, logs, cancel, run again and speed against GitHub">
   <p><strong>Runners</strong> starts with <strong>Needs a look</strong> when tests are failing: for each pull request or branch whose newest run failed or timed out, one row with <strong>Read why</strong> and <strong>Run again</strong>. A newer run on the same pull request or branch clears it. The page refreshes every 10 seconds while you look at it, says when it last updated, and keeps the last results with the time they are from if a refresh fails. Below it, Runners lists every job with its result and time. Open a job to see its steps and the last 200 KB of its log. People who may apply changes can <strong>Cancel</strong> a job: a queued job stops at once, a running one within about 3 seconds. They can also <strong>Run again</strong> a job that failed, timed out or was cancelled by a person (for example a flaky test or a runner that died): the same commit goes back in the queue, <code>v19/tests</code> on GitHub goes back to pending and the merge check waits for the new result. A job stopped because a newer commit arrived, or one whose <code>.v19/ci.json</code> was invalid, can't run again: test the newer commit, or fix the file in a new commit. The desktop app offers the same on a pull request as <strong>Run tests again</strong>.</p>
          <p>Running again never erases an earlier attempt. V19 keeps each attempt on the commit: its result, the step that failed, its exit code and the last 16 KB of its log, under <strong>Earlier attempts on this commit</strong> on the job page and the pull request. When an attempt passes after an earlier one failed on the very same commit, V19 marks it <strong>Flaky</strong> and names the step that failed first: nothing changed in the code, so the result depended on luck. The merge check counts the pass, so look at that step before you rely on it. Runners counts flaky passes beside passed and failed, and <strong>Flaky tests</strong> lists, for the last 30 days, each repository with flaky passes, how many of its tested commits passed only after a failed attempt and the steps that flaked most, with the commit they last flaked on. When a test fails in a step that has flaked in that repository in the last 30 days, the job page and the desktop pull request say so: another try may pass, but it won't fix the test. If V19 can't read that history it leaves the line out rather than saying the step never flaked. When tests fail, the job page and the desktop pull request name the failing tests above the steps, read from the lines your test tool prints (Vitest, Jest, pytest, Go, Cargo, RSpec, Maven Surefire and dotnet test): the first ten with their file, and how many more the log has. A file that failed before its tests ran is listed as a file that didn't run. For a flaky pass they name the tests of the attempt that failed. V19 only repeats what the log calls failing: when the log names none it shows no list, and when the kept end of the log was cut it says there may be more. Runners also lists <strong>Steps that got slower</strong>: for each repository, a step whose usual time over its last 5 passing runs is at least a quarter and 10 seconds longer than over the passing runs before them (up to 20), with both times, the time added to every run and the commit the slower runs start at. One stalled run doesn't count, and a step needs at least 10 passing runs in the last 30 days before V19 says anything. On a job page and the desktop pull request, a step that took at least half as long again as usual, and 10 seconds more, says so with its usual time. If V19 can't read step times it says so rather than saying nothing got slower. A commit can be tested at most 5 times; after that, fix the test or push a new commit.</p>
   <p>Each job shows where its time went: how long it <strong>waited for a runner</strong> and how long it <strong>ran</strong>. If the wait is the bigger number, add a second server or raise the limits; if the run is, look at the steps.</p>
   <p>When a pull request gets a new commit, V19 stops testing the older one by itself: a queued job is cancelled and a running one stops within about 3 seconds, marked &quot;stopped because a newer commit was pushed&quot;. Pushes to the default branch are never stopped this way and are picked up before pull requests, so a release isn&apos;t held up behind a queue of branches.</p>
   <p>After a job finishes, V19 looks up the GitHub Actions runs for the same commit and shows the two times side by side, both measured from the push so both include waiting for a machine. The box at the top compares the median of recent passing runs. When V19 is slower, the page says so.</p>
   <DocFigure src={`${M}/cockpit-runners.webp`} width={1600} height={894} alt="Cockpit Runners page with one server running test jobs, a speed comparison against GitHub Actions and five test jobs" caption="Runners with Northwind Bank's sample data: one server switched on, the speed against GitHub, and test jobs that passed, failed and are still running." />
  </DocSection>

  <DocSection id="isolation" kicker="04" title="What a test job can and can't do">
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>It runs in a fresh container on its own network. It can&apos;t reach the hosting network or databases on the same machine, and the cloud metadata address is blocked.</li>
    <li>Steps run as a normal user with CPU, memory, process-count and time limits. The container is removed when the job ends.</li>
    <li>The job never gets a GitHub token, the server agent&apos;s credential or any V19 secret. The runner downloads the code through a link that works for a few minutes and only for that commit.</li>
    <li>A shared cache folder keeps the npm cache between jobs on the same server, which makes later runs faster.</li>
    <li>A runner that stops reporting for 3 minutes loses its job, and a job no runner picks up within 6 hours is cancelled. The status on GitHub says why.</li>
   </ul>
   <p>Every server change, finished job, cancel request and run-again request is in the audit log.</p>
   <Callout variant="info" title="Limits today">Linux only. One job at a time per server; more servers in the workspace share the queue. Jobs don&apos;t get services such as Postgres yet. Builds for macOS and Windows stay on GitHub Actions.</Callout>
  </DocSection>
  <DocSection id="agent-runs" kicker="05" title="Let the Agent run commands">
   <p>The V19 Agent can use the same container to check its own work: install dependencies, run the tests, the type check or a build on a branch it wrote, read the result and fix what failed. An owner or admin allows it per server with <strong>Allow Agent runs</strong> on a server that already runs test jobs, and ticks the two tools under <Link href="/docs/permissions-model" className="underline">AI agents</Link> with <strong>Let the Agent run commands</strong>. It works in Build mode only.</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>A run is at most 8 commands and 30 minutes, on one of the Agent&apos;s own <code>v19/</code> branches at its current commit. The Agent can&apos;t choose a commit, an image, environment values or secrets.</li>
    <li>It uses the image, packages and plain values from <code>.v19/ci.json</code> when the branch has one, never its secrets or steps.</li>
    <li>It gets no V19 secret, no GitHub token and no deploy access, and has the same isolation as a test job.</li>
    <li>It is not the repository&apos;s tests: it never posts <code>v19/tests</code> and never counts toward a merge.</li>
    <li>Each person can have 2 runs waiting or running, and a workspace 40 runs in 24 hours. Test jobs go first.</li>
   </ul>
   <p>Runners lists every Agent run with its commands and result, and roles that can apply changes can cancel one. Requests, results, cancels and the server switch are in the audit log.</p>
  </DocSection>
  <DocSection id="deploys" kicker="06" title="Deploy with a V19 Runner">
   <p>A V19 Runner can also run a repository&apos;s deploy, so the deploy doesn&apos;t need GitHub Actions. Put the steps in <code>.v19/deploy.json</code>, in the same shape as <code>.v19/ci.json</code> (an image, steps, and V19 Secrets by name). In the desktop app an owner or admin opens Settings → Environments, chooses an environment and, under <strong>Deploy with a V19 Runner</strong>, picks the repository and a server that runs test jobs.</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li>It is an ordinary governed deploy: approvals, freezes, change windows, deploy slots and the production guard all apply before anything is queued. The file is read at the exact commit being deployed; without it the deploy is refused.</li>
    <li>The steps get the environment&apos;s variables as plain values, plus <code>V19_DEPLOY</code>, <code>V19_ENVIRONMENT</code>, <code>V19_COMMIT</code>, <code>V19_EXECUTION</code> and <code>V19_REPOSITORY</code>. They get only the V19 Secrets the file names, read for that environment when the runner starts and recorded against the deployment.</li>
    <li>A step can hand a value to later stages by printing <code>##v19[set-output name=IMAGE_TAG]v42</code>. It appears on the deployment&apos;s outputs; a value that looks like a credential is left out and the audit log says so.</li>
    <li>A rollback runs again the steps and values that the earlier deployment ran with (with <code>V19_DEPLOY=rollback</code>), not today&apos;s file.</li>
    <li>Deploys go before test jobs on the same server. Runners → Deploys shows each step live, and Stop ends a deploy at the next report; steps that already ran are not undone.</li>
    <li>A failed or timed-out deploy fails the deployment, names the step and opens an incident. A runner that stops reporting for 3 minutes ends the deploy as timed out, never as a success, and a deploy no runner takes within 30 minutes is cancelled before anything runs.</li>
    <li>Roll out across several servers: pick more than one server, put them in order and choose how many go at once (one, two, a quarter, half or all). Each batch must succeed before the next starts. A failure stops the rollout and names the servers that were never touched; Stop does the same. Each server&apos;s steps also get <code>V19_SERVER</code>, <code>V19_SERVERS</code> and <code>V19_BATCH</code>, and Runners → Deploys shows every server as a chip with its own steps and log.</li>
    <li>Choose what happens when a step fails: stop the deploy (the default), or pause and ask. A paused deploy waits at the top of Runners → Deploys until someone presses Retry (the same server again, up to 3 attempts, earlier attempts kept), Go on without it (rollouts only; the server keeps its old version, and the deploy counts as gone out only if another server succeeded) or Stop. A pause nobody answers in 24 hours ends as a stop.</li>
    <li>An image, workflow or V19 Hosting target for the same repository and environment wins, so V19 won&apos;t let you add a runner target beside one.</li>
   </ul>
   <Callout variant="info" title="Limits today">Deploy steps run in the same locked-down container as test jobs, but unlike test jobs they receive the secrets you name, so use a server you trust with that environment. Linux servers run them in a container; Windows servers run them as described below. Seen running in automated tests so far.</Callout>
  </DocSection>
  <DocSection id="windows" kicker="07" title="Deploy to Windows servers: IIS sites, app pools and services">
   <p>Install the Windows runner on a Windows Server 2019 or later (it uses the built-in PowerShell 5.1 and tar): copy <code>deploy/runner-windows</code> to the server and, as an administrator, run <code>install.ps1 -Url https://visionxixlabs.com -EnrollmentToken TOKEN</code> with an enrollment token from Hosting → Servers. It registers the scheduled task <strong>V19 Runner</strong>, which runs as SYSTEM, starts with the server and restarts itself. The server reports itself as Windows, so V19 sends it deploys only, never test jobs or Agent runs.</p>
   <p>Add <code>&quot;os&quot;: &quot;windows&quot;</code> to <code>.v19/deploy.json</code>. Steps can be PowerShell (<code>run</code>) or typed steps (<code>kind</code> with settings under <code>with</code>), which V19 checks before anything is queued:</p>
   <ul className="list-disc space-y-1 pl-5 text-zinc-300">
    <li><code>iis_app_pool</code>: name, .NET runtime (<code>v4.0</code> or none), pipeline, identity (ApplicationPoolIdentity, NetworkService, LocalService or a gMSA such as <code>CORP\web$</code>), start mode, idle timeout and recycle.</li>
    <li><code>iis_site</code>: copies a folder of the commit into a new release folder, points the site at it, sets bindings (https needs a certificate thumbprint already on the server) and checks an address. If the check fails, the site goes back to the release before, the step fails and the log says so.</li>
    <li><code>windows_service</code>: stops the service within its timeout, installs the new release, sets the start type and account (LocalService, NetworkService, LocalSystem or a gMSA), starts it and checks it is still running 5 seconds later. If it doesn&apos;t stay running, the release before is put back and started.</li>
    <li><code>http_check</code>: an address must answer with the status (and text) you name within the timeout.</li>
   </ul>
   <p>Each release keeps its own folder under <code>%ProgramData%\V19\apps</code> (the last 3 by default), and the site and service steps print <code>site_release</code> and <code>service_release</code> as outputs. Settings are passed to the step as data, never pasted into a command, so a value can&apos;t run code. A Linux file can&apos;t go to a Windows server or the other way round: the desktop preflight and the deploy both refuse it before anything is queued, and the runner refuses it again.</p>
   <Callout variant="info" title="Limits today">Steps run as SYSTEM on the server, with the secrets the file names, so use a server you trust with that environment. No passwords for accounts: use built-in accounts or a gMSA. Typed steps don&apos;t undo a database change or files outside their release folder. Tested on GitHub&apos;s Windows Server 2022 runners against a stand-in V19; not yet seen on a customer server.</Callout>
  </DocSection>
  <DocFooterNav />
 </>;
}

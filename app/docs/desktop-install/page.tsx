import type { Metadata } from "next";
import Link from "next/link";
import { DocHeader, DocSection, Step, Callout, TrustGrid, DocFooterNav, DocFeedback, DocFigure } from "@/components/docs/DocPrimitives";

export const metadata: Metadata = {
  title: "Install the desktop app — V19 Documentation",
  description: "Install V19 using verified release assets for macOS, Windows, and Linux.",
};

export default function DesktopInstallPage() {
  return (
    <>
      <DocHeader
        kicker="Desktop · Install"
        title="Install the desktop app."
        summary="The website explains and distributes V19 Agent. Deployment intake, approvals, guided operations, validation, and evidence workflows live in the installed application."
      />

      <Callout variant="info" title="Use the live release manifest">
        The <Link href="/download">download page</Link> shows direct links for verified installers from the public GitHub release manifest. When a download has not been confirmed, the platform link checks availability with the service. It shows the current release tag and the signing or notarization state supported by machine-readable release attestations. If an asset or attestation is absent, the page says so.
      </Callout>

      <DocFigure src="/docs/website-download.webp" alt="The V19 download page on visionxixlabs.com" caption="The public download page listing the current desktop installers by operating system, with each one's signing status (captured 6 Dec 2026)." width={1600} height={1000} />
      <DocSection id="installer-availability" title="Installer availability and download pauses">
        <p><strong>Check Windows availability</strong> and the corresponding macOS and Linux links ask the service to check the current release manifest for that platform. If the service confirms an installer, the link can continue to the matching file.</p>
        <p><strong>Desktop downloads are temporarily paused</strong> means the required service storage checks are unavailable. <strong>Release status unavailable</strong> means the current installer status could not be verified.</p>
        <p>To recheck installer availability, choose <strong>Recheck release status</strong> on the <Link href="/download">download page</Link>. From the installer availability screen, choose <strong>Return to downloads</strong>. Check the release and platform details before installing.</p>
      </DocSection>

      <DocSection id="current-state" title="What the current desktop build delivers" kicker="01">
        <ul className="list-disc list-inside space-y-1.5 text-zinc-400 ml-1">
          <li><strong>Installed workspace</strong> — desktop navigation for releases, approvals, connectors, validation, audit evidence, and related operational views</li>
          <li><strong>Desktop authentication</strong> — browser-approved pairing returns control to the installed application</li>
          <li><strong>Repository workspace</strong> — select, clone, inspect, edit, branch, commit, push, and open pull requests with repository-scoped access</li>
          <li><strong>Native shell</strong> — tray and notification integrations are available for supported application events</li>
          <li><strong>Explicit connection state</strong> — unavailable APIs, missing credentials, and connector failures remain visible</li>
          <li><strong>Persisted app state</strong> — nonsecret preferences use the file-backed app store; session credentials use the configured native vault. Persistence, upgrade migration, and vault-denial recovery require acceptance on each supported operating system.</li>
        </ul>
      </DocSection>

      <DocSection id="requirements" title="System requirements" kicker="02">
        <ul className="list-disc list-inside space-y-1.5 text-zinc-400 ml-1">
          <li><strong>macOS</strong> — Apple Silicon or Intel build matching your Mac; the release currently targets macOS 12 or later</li>
          <li><strong>Windows</strong> — Windows 10 or 11 on x64 with Microsoft Edge WebView2 available</li>
          <li><strong>Linux</strong> — x64 desktop with WebKitGTK 4.1 and GTK 3 runtime dependencies; use AppImage, Debian, or RPM packaging as appropriate</li>
          <li><strong>Browser engine for Tailwind 4 source builds</strong> — Safari 16.4+, Chrome 111+, or Firefox 128+. Desktop webviews need compatible engine updates; keep your operating system&apos;s web engine up to date.</li>
          <li><strong>Network</strong> — HTTPS access to the configured V19 API and any integrations you enable</li>
          <li><strong>External accounts</strong> — identity-provider and connector accounts remain your organization&apos;s responsibility; permissions vary by connector</li>
        </ul>
      </DocSection>

      <DocSection id="install-macos" title="Install — macOS (Apple Silicon + Intel)" kicker="03">
        <Step number={1} title="Download the matching DMG">
          <p>Visit <Link href="/download">/download</Link>. Choose Apple Silicon or Intel. A verified download link points directly to the matching asset from the current <code>desktop-v*</code> release.</p>
        </Step>
        <Step number={2} title="Verify the release if required">
          <p>Check the download page for the selected installer&apos;s verification details. If a matching detached <code>.asc</code> signature and a release public key are published, download both and run <code>gpg --verify installer.dmg.asc installer.dmg</code> using the actual filenames. Compare the SHA-256 digest when one is published. A missing signature or digest means that check is unavailable; if your organization requires it, wait for a release that provides it.</p>
        </Step>
        <Step number={3} title="Open the DMG and install">
          <p>Mount the disk image, drag <strong>V19</strong> to <code>/Applications</code>, and eject the image.</p>
        </Step>
        <Step number={4} title="Handle Gatekeeper according to the manifest">
          <p>The download page states whether each macOS build is signed and notarized. If it reports an unsigned developer build, right-click the app, choose <strong>Open</strong>, and review the warning. Organizations that forbid unsigned software should not install that asset.</p>
        </Step>
        <Step number={5} title="Complete desktop sign-in">
          <p>Choose browser sign-in in the app. Your browser approves the pairing request and the installed application polls for the scoped desktop session. A browser redirect is part of desktop authentication, not a separate web product.</p>
        </Step>
      </DocSection>

      <DocSection id="install-windows" title="Install — Windows x64" kicker="04">
        <p>The simplest way on Windows is <a href="https://apps.microsoft.com/detail/9NT5CQGD24GL" className="underline underline-offset-2">V19 Studio in the Microsoft Store</a>. Microsoft signs and updates it, so there is no SmartScreen warning. To use the direct installer instead, follow these steps.</p>
        <Step number={1} title="Download MSI or EXE">
          <p>The generic Windows download prefers the MSI when it is present in the live manifest. The release page also exposes the NSIS <code>.exe</code>.</p>
        </Step>
        <Step number={2} title="Verify before running">
          <p>If the selected installer has a matching <code>.asc</code> signature and release public key, verify that signature before running it. Compare the published SHA-256 digest when available. A .asc signature is not Windows Authenticode signing. For a Windows install signed by Microsoft, use the Microsoft Store version.</p>
        </Step>
        <Step number={3} title="Review SmartScreen">
          <p>Unsigned builds can trigger SmartScreen. Review the publisher state and your organization&apos;s policy before choosing <strong>More info</strong> → <strong>Run anyway</strong>.</p>
        </Step>
        <Step number={4} title="Install and sign in">
          <p>Complete the installer, launch V19, and approve the desktop pairing flow in your browser.</p>
        </Step>
      </DocSection>

      <DocSection id="install-linux" title="Install — Linux x64" kicker="05">
        <Step number={1} title="Choose a package">
          <p>The generic Linux button prefers AppImage. The release page also provides <code>.deb</code> and <code>.rpm</code> assets when available.</p>
        </Step>
        <Step number={2} title="Review available verification details">
          <p>When a matching detached <code>.asc</code> signature and release public key are published, verify the selected package before installation. Compare its published SHA-256 digest when available. Do not assume every package includes a signature; if required verification is missing, wait for an appropriate release.</p>
        </Step>
        <Step number={3} title="Install or run">
          <p>Run the commands for the package you verified. These examples use v0.1.41. Substitute the exact filename for the version you downloaded.</p>
          <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`chmod +x ./V19_0.1.41_amd64.AppImage
./V19_0.1.41_amd64.AppImage

sudo dpkg -i ./V19_0.1.41_amd64.deb
sudo rpm -i ./V19-0.1.41-1.x86_64.rpm`}</pre>
        </Step>
        <Step number={4} title="Sign in">
          <p>Open V19 from the desktop menu or AppImage and approve the pairing flow in your browser.</p>
        </Step>
      </DocSection>

      <DocSection id="updates" focusHeading title="Desktop updates, going back, and website deployments" kicker="06">
        <p>A website deployment does not replace or update the desktop app installed on your computer. Desktop changes arrive as a separately published, signed release, and a newer V19 version installs from inside the app.</p>
        <p><strong>From V19 0.1.34, V19 updates itself.</strong> It checks for a new release shortly after it starts and every six hours. When one is ready, a notice at the top of the window offers <strong>Update and restart</strong>; nothing installs until you choose it, and V19 reopens where you left off. Every update package is signed with the V19 update key built into the app and is checked before it installs, so a package that does not match is never run. Earlier versions do not update themselves: install 0.1.34 or later once from the <Link href="/download">download page</Link>.</p>
        <p><strong>Releases arrive in stages.</strong> A new release goes to about 10% of installs at first, half after a day and everyone after three days. If a problem shows up, Vision XIX Labs can pause the release so nobody new receives it, or withdraw it: installs already on a withdrawn release are offered the previous good release automatically.</p>
        <p><strong>Going back a version.</strong> Open <strong>Settings → General → About this app</strong> and choose <strong>Go back to previous version</strong>, then <strong>Go back now</strong>. V19 installs the previous signed release and restarts; your workspace, sign-in and settings stay as they are. You can update again at any time. V19 never goes back to a release older than 0.1.34.</p>
        <p><strong>Where in-app updates are off.</strong> The Microsoft Store edition is updated by the Store. Linux <code>.deb</code> and <code>.rpm</code> installs are updated by your package manager; the AppImage updates itself. When your organization sets <code>updateNotices: false</code>, V19 neither checks nor installs updates because IT decides when to upgrade. On Windows, an all-users MSI installation asks for administrator approval when it updates.</p>
        <p>In <strong>Settings → General → About this app</strong>, <strong>Installed version</strong> comes from the installed app, and <strong>Check for updates</strong> asks right away. From 0.1.35 you can also choose <strong>Check for Updates…</strong> in the <strong>V19</strong> menu on macOS or the <strong>Help</strong> menu on Windows and Linux; the result shows at the top of the window. <strong>Review releases</strong> opens the download page, where every release lists its installers, SHA-256 checksums and signatures. Read the public <a href="https://github.com/sahme209/axiom-releases/releases" target="_blank" rel="noopener noreferrer">V19 release notes</a> for what changed.</p>
        <DocFigure src="/docs/whats-new/2026-12-05/desktop-updates.webp" width={1600} height={1000} alt="Desktop Settings showing an update ready to install" caption="Check for updates found a newer version; Update and restart installs it and reopens V19 where you left off. Version numbers are an example." />
      </DocSection>

      <DocSection id="enterprise" title="Deploy V19 across your organization" kicker="07">
        <p>IT teams can push V19 from their own software catalog or company app store with Microsoft Intune, Configuration Manager (SCCM), Jamf or their Linux package tooling. Every installer is listed with its SHA-256 checksum and a detached GPG signature on the release page; verify them before you add a package to your catalog. The <Link href="/docs/enterprise-deployment" className="underline underline-offset-2">IT deployment guide</Link> covers every package, Group Policy and configuration-profile settings, and how to check signatures and build provenance.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">Windows (Intune, SCCM, other tools)</h3>
        <p>Use the <code>.msi</code>. It installs for all users under Program Files and keeps the same upgrade code in every release, so a newer MSI replaces the older one. In Intune, add it as a line-of-business app; Intune detects it by its product code. Silent install and removal:</p>
        <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`msiexec /i V19_0.1.41_x64_en-US.msi /qn /norestart
msiexec /x V19_0.1.41_x64_en-US.msi /qn /norestart`}</pre>
        <p>The direct installers are not Authenticode-signed, so SmartScreen can warn when people install by hand; managed installs are not affected. The Microsoft Store edition (V19 Studio, ID 9NT5CQGD24GL) is signed by Microsoft and can be deployed from Intune as a Microsoft Store app or with winget.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">macOS (Jamf, Intune)</h3>
        <p>Check the download page for the release you deploy: current macOS disk images are signed and notarized, and Windows builds are not yet Authenticode-signed. Deploy the <code>.dmg</code> directly where your tool supports disk images, such as Intune&apos;s macOS app (DMG) type, or turn it into a package for Jamf:</p>
        <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`hdiutil attach V19_0.1.41_aarch64.dmg -nobrowse -mountpoint /tmp/v19
pkgbuild --component /tmp/v19/V19.app --install-location /Applications V19-0.1.41.pkg
hdiutil detach /tmp/v19`}</pre>
        <h3 className="mt-5 text-[15px] font-medium text-white">Linux</h3>
        <p>Add the <code>.deb</code> or <code>.rpm</code> to your internal repository and install it with your configuration tooling, for example <code>apt install ./V19_0.1.41_amd64.deb</code> or <code>dnf install ./V19-0.1.41-1.x86_64.rpm</code>.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">Organization settings</h3>
        <p>From V19 0.1.28, IT can place a settings file on each computer. V19 reads it when it starts, and people cannot change it without administrator rights:</p>
        <ul className="list-disc space-y-1 pl-5 text-zinc-400">
          <li>Windows: <code>%ProgramData%\VisionXIXLabs\V19\policy.json</code></li>
          <li>macOS: <code>/Library/Application Support/VisionXIXLabs/V19/policy.json</code></li>
          <li>Linux: <code>/etc/v19/policy.json</code></li>
        </ul>
        <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`{
  "managedBy": "Example Health IT",
  "allowedWorkspaceIds": ["org_your_workspace_id"],
  "updateNotices": false,
  "serverUrl": "https://v19.example-health.internal"
}`}</pre>
        <p>Every setting is optional. <code>allowedWorkspaceIds</code> limits V19 on that computer to your company&apos;s workspaces: signing in to any other workspace shows a locked screen with only Sign out. <code>updateNotices: false</code> hides the latest-release check and turns off in-app updates, because your team decides when to upgrade. <code>managedBy</code> appears in Settings. <code>serverUrl</code> (from V19 0.1.30) points V19 at your own self-hosted V19 server (see <code>deploy/self-hosted</code>) instead of visionxixlabs.com. Self-hosting is a preview: there is no published server image or support commitment yet, and AI features still need a model provider your server can reach unless you use offline AI (also a preview). It must be a plain <code>https://host</code> or <code>https://host:port</code> address. Sign-in, the session and every request then go to that server only, and V19 keeps that server&apos;s session separate from any visionxixlabs.com session. Your server&apos;s certificate must be trusted by the computer, as your internal certificate authority usually is. If the file exists but cannot be read, or contains a setting V19 does not recognize, V19 stays locked and asks people to contact IT, so a broken file never silently removes a restriction. Find your workspace ID in the cockpit under Settings → Security.</p>
        <p>Ready-made scripts write the file with the right encoding and permissions. Each one checks its values first and refuses anything V19 would not accept, so it never leaves a file that locks every computer:</p>
        <ul className="list-disc space-y-1 pl-5 text-zinc-400">
          <li><a className="text-white underline underline-offset-2" href="/enterprise/v19-policy-windows.ps1" download>v19-policy-windows.ps1</a>: an Intune platform script or Configuration Manager script, run as SYSTEM. Only Administrators and SYSTEM can change the folder; everyone else can read it.</li>
          <li><a className="text-white underline underline-offset-2" href="/enterprise/v19-policy-macos.sh" download>v19-policy-macos.sh</a>: a Jamf policy script (parameters 4 to 7), or an Intune macOS shell script.</li>
          <li><a className="text-white underline underline-offset-2" href="/enterprise/v19-policy-linux.sh" download>v19-policy-linux.sh</a>: for Ansible, Puppet or any root shell.</li>
        </ul>
        <pre className="rounded-lg bg-black/40 border border-white/6 p-3 text-[12px] font-mono text-zinc-300 whitespace-pre-wrap wrap-anywhere">{`powershell -ExecutionPolicy Bypass -File v19-policy-windows.ps1 -ManagedBy "Example Health IT" -AllowedWorkspaceIds org_your_workspace_id -UpdateNotices:$false
sudo bash v19-policy-macos.sh "Example Health IT" "org_your_workspace_id" false`}</pre>
        <h3 className="mt-5 text-[15px] font-medium text-white">Network and proxies</h3>
        <p>V19 connects only to <code>visionxixlabs.com</code> over HTTPS (port 443); allow that domain and its subdomains through your firewall. Sign-in opens the person&apos;s default browser and returns through the <code>axiom-agent://</code> link, which the installer registers. V19 uses the computer&apos;s proxy settings on Windows and macOS, and the <code>HTTPS_PROXY</code> environment variable on Linux. It trusts the operating system&apos;s certificate store, so certificates your company adds for TLS inspection are honored without extra setup.</p>
      </DocSection>

      <DocSection id="offline" title="Working offline and crash reports" kicker="08">
        <p>When your computer is offline, or V19 can&apos;t reach its service, a banner at the top of the app says so. Screens you opened in the last three days show the data V19 saved on this computer, and the banner says when it was saved, so you know it may be out of date.</p>
        <p>Deploys, merges, rollbacks and every other change are paused while offline. V19 refuses them before anything is sent and tells you nothing was deployed or changed. They are not queued, so nothing starts by itself when you reconnect: you start it again yourself. The one exception is an approval vote you cast from the tray icon, which is sent once you are back online if that is within 30 minutes; after that it is dropped and you vote again.</p>
        <p>Saved data belongs to the account you are signed in with, is never shown to another account on the same computer, and is erased when you sign out. Sign-in, key, pairing and billing answers are never saved.</p>
        <p><strong>Send crash reports</strong> in <strong>Settings → Profile → Privacy</strong> is off unless you turn it on. When it is on and V19 crashes, it sends the error message and stack trace, the app version, your operating system and the name of the screen that was open to V19&apos;s own service, with no sign-in attached. Emails, links, file paths, IDs, quoted text and credentials are removed on your computer and again on our server. No third-party crash service receives them, and reports are deleted after 90 days.</p>
      </DocSection>

      <DocSection id="trust" title="Trust questions">
        <TrustGrid
          items={[
            { question: "Is this a browser product?", answer: "No. The website provides product information, documentation, verified downloads, and an isolated sample-data sandbox. Operational workflows are delivered by the installed app." },
            { question: "Are current builds signed and notarized?", answer: "Only when the live release manifest has explicit signing attestations. Detached GPG signatures verify release origin but do not replace Apple notarization or Windows Authenticode." },
            { question: "Where is the desktop session stored?", answer: "The source configures native credential storage: macOS Keychain, Windows Credential Manager, or Linux Secret Service. Native storage errors block credential writes; legacy file-backed values are removed only after a successful native write. Actual persistence, upgrade migration, and denied-vault recovery still require acceptance on each platform; compilation alone does not verify them." },
            { question: "Can the desktop app deploy?", answer: "Execution availability depends on the installed release, a configured and verified connection, current permissions, a separately approved operation, and the required release attestations and deployment checks. A saved plan, ticket preview, or advisory review does not authorize execution. An unavailable or disabled operation remains blocked until its requirements are met." },
            { question: "Does it update automatically?", answer: "Not currently. Install newer verified releases manually." },
            { question: "Can a deploy start by itself after I reconnect?", answer: "No. Changes are refused while offline and are never queued. Only an approval vote cast from the tray is sent later, and only within 30 minutes." },
            { question: "Does the desktop app send telemetry?", answer: "Only crash reports, and only if you turn them on in Settings. They are scrubbed on your computer, carry no sign-in, account or workspace, and go to V19's own service." },
            { question: "Which verification details should I check?", answer: "Check the selected release and installer, its published SHA-256 digest when available, any matching detached signature and release public key, and the platform signing or notarization attestations. Missing evidence is not a passed check. Automated source tests do not establish clean installation or signature verification on your target OS." },
          ]}
        />
      </DocSection>

      <DocFooterNav />
      <DocFeedback />
    </>
  );
}

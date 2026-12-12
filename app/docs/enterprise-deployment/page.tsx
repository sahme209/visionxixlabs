import type { Metadata } from "next";
import Link from "next/link";
import { DocHeader, DocSection, Callout, CodeBlock, DocFooterNav, DocFeedback } from "@/components/docs/DocPrimitives";
import { DeploymentKitBuilder } from "@/components/docs/DeploymentKitBuilder";

export const metadata: Metadata = {
  title: "Deploy V19 across your organization — V19 Documentation",
  description: "IT admin guide: approved packages, silent install, Intune, Configuration Manager, Jamf, Kandji, winget, organization settings, verification and network requirements for the V19 desktop app.",
};

const cell = "border-b border-white/6 px-3 py-2 align-top text-[12.5px] text-zinc-300";
const head = "border-b border-white/10 px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-zinc-400";

function Table({ columns, rows, label }: { columns: string[]; rows: string[][]; label: string }) {
  return (
    <div className="my-4 overflow-x-auto rounded-lg border border-white/8" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full border-collapse">
        <thead><tr>{columns.map((c) => <th key={c} scope="col" className={head}>{c}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((v, i) => <td key={i} className={cell}>{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export default function EnterpriseDeploymentPage() {
  return (
    <>
      <DocHeader
        kicker="Desktop · IT deployment"
        title="Deploy V19 across your organization."
        summary="For IT and security teams: which V19 package to approve, how to push it silently with Intune, Configuration Manager, Jamf, Kandji or your Linux tooling, how to lock it to your company, and how to check every file before it enters your catalog."
      />

      <Callout variant="safe" title="Short version">
        Windows: deploy <strong>V19 Studio from the Microsoft Store</strong> (ID <code>9NT5CQGD24GL</code>), which Microsoft signs and keeps up to date, or the MSI. macOS: deploy the Developer ID signed and Apple-notarized disk image. Linux: the <code>.deb</code> or <code>.rpm</code>. Then push organization settings with Group Policy, an Intune ADMX import, a macOS configuration profile or a small JSON file. The kit builder below writes the exact commands and files for your tool and the current release.
      </Callout>

      <DeploymentKitBuilder />

      <DocSection id="packages" title="Which package to approve" kicker="01">
        <Table
          label="V19 packages by platform"
          columns={["Platform", "Package", "Signed by", "Best for"]}
          rows={[
            ["Windows (recommended)", "Microsoft Store: V19 Studio, ID 9NT5CQGD24GL", "Microsoft (Store-signed MSIX)", "Intune “Microsoft Store app (new)”, winget, company portal"],
            ["Windows", "V19_<version>_x64_en-US.msi", "GPG release key; not Authenticode-signed", "Configuration Manager, Intune line-of-business, Group Policy software install"],
            ["Windows", "V19_<version>_x64-setup.exe (per-user)", "GPG release key; not Authenticode-signed", "People installing for themselves without admin rights"],
            ["macOS (Apple Silicon / Intel)", "V19_<version>_aarch64.dmg / _x64.dmg", "Apple Developer ID (Vision XIX Labs LLC, team FG5N98FE6W) and notarized by Apple", "Intune macOS app (DMG), Jamf, Kandji, Mosyle"],
            ["Linux x64", ".deb, .rpm, .AppImage", "GPG release key", "apt/dnf internal repositories, Ansible, Puppet"],
          ]}
        />
        <p>Every file is listed on the <Link href="/download">download page</Link> and the public <a href="https://github.com/sahme209/axiom-releases/releases" target="_blank" rel="noopener noreferrer">release page</a> with its size, SHA-256 checksum and detached GPG signature. The direct Windows installers are not yet Authenticode-signed, so SmartScreen can warn when someone opens them by hand; installs pushed by Intune or Configuration Manager are not affected, and the Store edition has no warning.</p>
        <p>Each release is installed on clean Windows and macOS machines the way an MDM would install it: a silent MSI install with Group Policy values applied and then removed, and the notarized disk image wrapped as a package with managed preferences. The <a href="https://github.com/sahme209/visionxixlabs/actions/workflows/enterprise-packaging.yml" target="_blank" rel="noopener noreferrer">enterprise packaging runs</a> are public.</p>
      </DocSection>

      <DocSection id="windows" title="Windows: Intune, Configuration Manager, winget" kicker="02">
        <h3 className="mt-2 text-[15px] font-medium text-white">Microsoft Store (recommended)</h3>
        <p>In Intune, add an app of type <strong>Microsoft Store app (new)</strong>, search for <strong>V19 Studio</strong> and assign it as required or available. Microsoft installs it for each user and updates it automatically. With winget, for example from a Configuration Manager script or a provisioning package:</p>
        <CodeBlock language="powershell">{`winget install --id 9NT5CQGD24GL --source msstore --accept-package-agreements --accept-source-agreements --silent`}</CodeBlock>
        <h3 className="mt-5 text-[15px] font-medium text-white">MSI</h3>
        <p>The MSI installs for all users under Program Files and keeps the same upgrade code in every release (<code>{"{A3C7DA37-1792-51F2-8B3A-8848B1B33F88}"}</code>), so a newer MSI replaces the older one. Intune detects it by its product code; Configuration Manager can use the MSI product code or the upgrade code as the detection rule.</p>
        <CodeBlock language="cmd">{`msiexec /i V19_<version>_x64_en-US.msi /qn /norestart /l*v %TEMP%\\v19-install.log
msiexec /x V19_<version>_x64_en-US.msi /qn /norestart`}</CodeBlock>
        <p>The MSI is not listed in the community winget repository yet. Until it is, use the Store ID above with winget, or deploy the MSI directly.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">Per-user installer (.exe)</h3>
        <p>The <code>-setup.exe</code> installs for the current user without administrator rights. Silent install is <code>/S</code>; remove it with the uninstaller in the user&apos;s profile, also with <code>/S</code>.</p>
        <CodeBlock language="cmd">{`V19_<version>_x64-setup.exe /S`}</CodeBlock>
        <h3 className="mt-5 text-[15px] font-medium text-white">Detection and version reporting</h3>
        <p>The MSI and the per-user installer both register V19 under the standard uninstall keys with the display name <code>V19</code>. This script works as an Intune custom detection rule (it prints the version and exits 0 when V19 is installed) and as an inventory check. The Microsoft Store edition is a packaged app and does not use these keys; Intune tracks it on its own.</p>
        <CodeBlock language="powershell">{`$keys = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
        'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$app = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'V19' | Select-Object -First 1
if ($app) { Write-Output $app.DisplayVersion; exit 0 } else { exit 1 }`}</CodeBlock>
      </DocSection>

      <DocSection id="macos" title="macOS: Intune, Jamf, Kandji" kicker="03">
        <p>The disk images are signed with the Vision XIX Labs Developer ID and notarized by Apple, with the ticket stapled, so Gatekeeper accepts them without an internet check. The bundle identifier is <code>com.visionxixlabs.axiom</code>; use it with <code>CFBundleShortVersionString</code> as the detection rule.</p>
        <ul className="list-disc space-y-1 pl-5 text-zinc-400">
          <li><strong>Intune:</strong> add a <strong>macOS app (DMG)</strong> and upload the disk image for your Macs&apos; chip.</li>
          <li><strong>Jamf Pro / Kandji:</strong> upload the DMG as a custom app, or wrap the app in a package for your catalog:</li>
        </ul>
        <CodeBlock language="bash">{`hdiutil attach V19_<version>_aarch64.dmg -nobrowse -mountpoint /tmp/v19
pkgbuild --component /tmp/v19/V19.app --install-location /Applications V19-<version>.pkg
hdiutil detach /tmp/v19`}</CodeBlock>
        <p>The app inside stays signed and notarized. Sign the wrapper with your own installer certificate if your tool requires a signed package (for example Intune&apos;s macOS LOB .pkg type).</p>
        <p>To report the installed version, for example as a Jamf Pro extension attribute:</p>
        <CodeBlock language="bash">{`#!/bin/sh
v=$(defaults read /Applications/V19.app/Contents/Info.plist CFBundleShortVersionString 2>/dev/null)
echo "<result>\${v:-Not installed}</result>"`}</CodeBlock>
      </DocSection>

      <DocSection id="linux" title="Linux" kicker="04">
        <p>Add the <code>.deb</code> or <code>.rpm</code> to your internal repository and install it with your configuration tooling:</p>
        <CodeBlock language="bash">{`sudo apt install ./V19_<version>_amd64.deb
sudo dnf install ./V19-<version>-1.x86_64.rpm`}</CodeBlock>
      </DocSection>

      <DocSection id="verify" title="Check every file before it enters your catalog" kicker="05">
        <p>Download the release public key once from the <a href="https://github.com/sahme209/axiom-releases" target="_blank" rel="noopener noreferrer">release repository</a> (<code>axiom-public-key.asc</code>) and confirm its fingerprint is <code>857B 2A06 984C D231 559F 4BB4 7A96 19F5 9D35 D120</code>. Then:</p>
        <CodeBlock language="bash">{`# Release-key signature on any file
gpg --import axiom-public-key.asc
gpg --verify V19_<version>_x64_en-US.msi.asc V19_<version>_x64_en-US.msi

# Checksums for every file at once (releases after 0.1.30 include a signed SHA256SUMS)
gpg --verify SHA256SUMS.asc SHA256SUMS && sha256sum -c SHA256SUMS --ignore-missing

# Build provenance: proves the file was built by this repository's release workflow (releases after 0.1.30)
gh attestation verify V19_<version>_aarch64.dmg --repo sahme209/visionxixlabs

# macOS: Developer ID signature and stapled notarization
codesign --verify --verbose=2 V19_<version>_aarch64.dmg
xcrun stapler validate V19_<version>_aarch64.dmg
spctl --assess --type open --context context:primary-signature --verbose V19_<version>_aarch64.dmg`}</CodeBlock>
        <p>Each release also publishes a CycloneDX software bill of materials (<code>-sbom.cdx.json</code>) and a source-bound candidate manifest listing the source commit, build run and SHA-256 of every file.</p>
      </DocSection>

      <DocSection id="settings" title="Organization settings" kicker="06">
        <p>Push settings with whichever tool you already use. Every setting is optional. Use <strong>one</strong> method per computer: if V19 finds two (for example a JSON file and a Group Policy), it stays locked and asks people to contact IT, so an old file can never quietly override what you pushed.</p>
        <Table
          label="Organization settings"
          columns={["Setting", "Group Policy / registry value", "Effect"]}
          rows={[
            ["managedBy", "ManagedBy (text)", "Your organization's name, shown in Settings as “Managed by”."],
            ["allowedWorkspaceIds", "AllowedWorkspaceIds (one per line)", "Limits V19 to your workspaces; any other workspace shows a locked screen with only Sign out."],
            ["updateNotices", "UpdateNotices (1 or 0)", "0 hides the new-release notice and turns off in-app updates (from 0.1.34), because IT decides when to upgrade."],
            ["companySignIn", "CompanySignIn (1 or 0)", "1 opens your company sign-in (SAML or OIDC) page when people sign in. Pair it with “Require company sign-in” in the cockpit to make SSO the only way in."],
            ["serverUrl", "ServerUrl (text)", "Points V19 at your own V19 server (self-hosted preview). https://host or https://host:port only."],
          ]}
        />
        <h3 className="mt-5 text-[15px] font-medium text-white">Windows: Group Policy or Intune (V19 0.1.31 and later)</h3>
        <p>Download <a className="text-white underline underline-offset-2" href="/enterprise/admx/V19.admx" download>V19.admx</a> and <a className="text-white underline underline-offset-2" href="/enterprise/admx/en-US/V19.adml" download>en-US/V19.adml</a>. Copy them to your central store (<code>\\domain\SYSVOL\domain\Policies\PolicyDefinitions</code>), or import them in Intune under <strong>Devices → Configuration → Import ADMX</strong> and create a Templates profile. The settings appear under <strong>Vision XIX Labs → V19</strong> and are written to <code>HKLM\SOFTWARE\Policies\VisionXIXLabs\V19</code>.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">macOS: configuration profile (V19 0.1.31 and later)</h3>
        <p>Edit the sample <a className="text-white underline underline-offset-2" href="/enterprise/v19-settings.mobileconfig" download>v19-settings.mobileconfig</a> and upload it to Jamf, Kandji, Intune or your MDM as a custom profile, or enter the same keys for the preference domain <code>com.visionxixlabs.axiom</code> in Jamf&apos;s Application &amp; Custom Settings.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">Any platform: settings file (V19 0.1.28 and later)</h3>
        <p>A JSON file at <code>%ProgramData%\VisionXIXLabs\V19\policy.json</code>, <code>/Library/Application Support/VisionXIXLabs/V19/policy.json</code> or <code>/etc/v19/policy.json</code>. The ready-made scripts check every value and set admin-only permissions: <a className="text-white underline underline-offset-2" href="/enterprise/v19-policy-windows.ps1" download>Windows (PowerShell)</a>, <a className="text-white underline underline-offset-2" href="/enterprise/v19-policy-macos.sh" download>macOS (Jamf parameters 4 to 8)</a> and <a className="text-white underline underline-offset-2" href="/enterprise/v19-policy-linux.sh" download>Linux</a>.</p>
        <CodeBlock language="json">{`{
  "managedBy": "Example Health IT",
  "allowedWorkspaceIds": ["org_your_workspace_id"],
  "updateNotices": false,
  "companySignIn": true
}`}</CodeBlock>
        <p>Find your workspace ID in the cockpit under Settings → Security. A setting V19 does not recognize, a wrong value type or an unreadable source keeps V19 locked until IT fixes it, so a broken policy never silently removes a restriction. Settings → General in the app shows which organization manages it.</p>
      </DocSection>

      <DocSection id="check" title="Check a computer, upgrade and remove" kicker="07">
        <h3 className="mt-2 text-[15px] font-medium text-white">When V19 shows a locked screen</h3>
        <p>V19 locks rather than guess when its organization settings are broken. Run the read-only check on that computer: <a className="text-white underline underline-offset-2" href="/enterprise/v19-check-windows.ps1" download>Windows (PowerShell)</a> or <a className="text-white underline underline-offset-2" href="/enterprise/v19-check.sh" download>macOS and Linux</a>. It changes nothing. It prints the installed version, each settings source it found, and the exact problem: two sources on one computer, a setting V19 does not know, or a wrong value.</p>
        <CodeBlock language="text">{`V19 version: 0.1.43
Group Policy / Intune: settings found (2) at HKLM:\SOFTWARE\Policies\VisionXIXLabs\V19
Settings file: settings found (1) at C:\ProgramData\VisionXIXLabs\V19\policy.json
PROBLEM: two settings sources on this computer (Group Policy and the settings file). Remove one; V19 locks when it finds two
RESULT: V19 will lock: two settings sources on this computer ...`}</CodeBlock>
        <p>It exits 0 when the computer is fine, 1 when V19 will lock and 2 when V19 is not installed, so it works as an Intune remediation detection script. On a Mac, <code>bash v19-check.sh --jamf</code> prints one line for a Jamf Pro extension attribute, so you can list every Mac with a problem. The check follows the app&apos;s rules, and the app has the last word: Settings → General shows what it loaded.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">Upgrade on your schedule</h3>
        <p>Set <code>updateNotices</code> to off and V19 stops offering new releases and turns off in-app updates, so the version only changes when you push one. To upgrade, deploy the newer package: the MSI replaces the older one (same upgrade code), the disk image or package replaces <code>/Applications/V19.app</code>, and <code>apt</code> or <code>dnf</code> upgrade in place. The Microsoft Store edition is updated by Microsoft; use the MSI if you need to hold a version. Earlier releases stay on the <a href="https://github.com/sahme209/axiom-releases/releases" target="_blank" rel="noopener noreferrer">release page</a> with their checksums and signatures. To go back to one, remove V19 and install the earlier package.</p>
        <h3 className="mt-5 text-[15px] font-medium text-white">Remove V19 and its settings</h3>
        <CodeBlock language="bash">{`# Windows (MSI): the product code is in the uninstall key the detection script reads
msiexec /x V19_<version>_x64_en-US.msi /qn /norestart
reg delete "HKLM\SOFTWARE\Policies\VisionXIXLabs\V19" /f
del "%ProgramData%\VisionXIXLabs\V19\policy.json"

# macOS: remove the app, then unassign the configuration profile in your MDM
sudo rm -rf /Applications/V19.app "/Library/Application Support/VisionXIXLabs"

# Linux
sudo apt remove v19   # or: sudo dnf remove "$(rpm -qa | grep -i '^v19-')"
sudo rm -rf /etc/v19`}</CodeBlock>
        <p>The person&apos;s sign-in is kept in the operating system&apos;s credential store (Keychain, Credential Manager or Secret Service), not in a file. Ask people to sign out before you remove V19, or use <Link href="/docs/members#sign-out-everywhere">Sign out everywhere</Link> in the cockpit, which disconnects their desktop apps at once.</p>
      </DocSection>

      <DocSection id="network" title="Network, proxies and certificates" kicker="08">
        <p>V19 connects only to <code>visionxixlabs.com</code> over HTTPS (port 443), or to your own server when <code>serverUrl</code> is set. Sign-in opens the person&apos;s default browser and returns through the <code>axiom-agent://</code> link, which every installer registers. V19 uses the system proxy on Windows and macOS and <code>HTTPS_PROXY</code> on Linux, and trusts the operating system certificate store, so TLS-inspection certificates your company deploys work without extra setup. Connectors and AI model providers your team enables are reached from the V19 service, not from the desktop.</p>
      </DocSection>

      <DocSection id="security-review" title="Security review and vendor onboarding" kicker="09">
        <p>The <Link href="/trust#security-review">Trust page</Link> has answers to common vendor security questionnaire topics (SIG Lite and CAIQ style), the data-flow diagram, the subprocessor list and current limits, including that V19 holds no SOC 2 or ISO 27001 certification yet. Download the answers as a spreadsheet for your vendor-risk tool, and report vulnerabilities through <a href="/.well-known/security.txt">security.txt</a>.</p>
      </DocSection>

      <DocSection id="self-hosted" title="Run V19 on your own servers" kicker="10">
        <p>The V19 service itself (web app, API, scheduled jobs) can run inside your network, with your own PostgreSQL 15 or later. Two packages, both in the repository under <code>deploy/</code>: a Docker Compose kit for one server and a Helm chart for Kubernetes. Point the desktop app at it with the <code>serverUrl</code> setting above.</p>
        <ul>
          <li><strong>Upgrades without downtime.</strong> The Helm chart runs at least two copies behind a disruption budget; a new version starts only once its own migrations are applied, and the old one keeps serving meanwhile. Before any migration V19 takes a backup and checks it (SHA-256, age, the exact database state), and it refuses a migration that would break the version still running (a dropped or renamed column, a new required column), naming the statement. Such a release goes through a short planned maintenance window instead. A database from a newer version is never downgraded.</li>
          <li><strong>Backups you can restore.</strong> A nightly <code>pg_dump</code> backup with a manifest (checksum, size, schema state), kept 14 by default, plus the one before each upgrade. Restoring checks the checksum, refuses a database that already has tables and restores in one transaction, immutable audit history guards included. Keep your managed database&apos;s own point-in-time recovery on as well.</li>
          <li><strong>Off-site, encrypted.</strong> Optionally each backup is copied to any S3-compatible bucket, encrypted before it leaves (names too), and only counted once it is read back and its checksum matches; one command fetches a copy back for restore. Lose the passphrase and nobody can read the copies.</li>
          <li><strong>Air-gapped.</strong> <code>airgap/bundle.sh</code> packs every image, the compose kit and the chart into one file with checksums; <code>load.sh</code> checks it on the other side and loads or pushes the images to your registry. With <code>V19_EGRESS=locked</code> the server refuses every outgoing call except loopback, cluster services and hosts you list; the chart&apos;s NetworkPolicy and the compose overlay&apos;s internal network enforce the same at the network. Connectors to outside services and cloud AI stop working there by design; local AI through your own model server keeps working.</li>
          <li><strong>Locked down.</strong> Non-root with a fixed user, read-only root filesystem, no Linux capabilities, no service-account token. Health at <code>/api/self-hosted/health</code>.</li>
          <li><strong>Watched.</strong> Prometheus metrics at <code>/api/self-hosted/metrics</code> (bearer token, off by default) with an optional ServiceMonitor and alert rules; nothing unread is reported as 0.</li>
          <li><strong>OpenShift.</strong> <code>openshift.enabled</code> lets the restricted-v2 SCC assign the user and adds a Route. Rendered in CI, not yet run on a real OpenShift cluster.</li>
        </ul>
        <p>What is tested: the upgrade checks, backup and restore run against a real PostgreSQL 17 in our test suite and CI, and CI installs the chart on a Kubernetes cluster and upgrades it while requests keep flowing. Database high availability comes from your PostgreSQL (a managed service or an operator); the bundled database is for trials only.</p>
      </DocSection>

      <DocFooterNav />
      <DocFeedback />
    </>
  );
}

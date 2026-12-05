"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ScreenShowcase } from "@/components/marketing/ScreenShowcase";
import { TiltShot } from "@/components/marketing/TiltShot";
import Link from "next/link";
import {
  ArrowDownTrayIcon,
  ArrowRightIcon,
  CommandLineIcon,
  ComputerDesktopIcon,
  GlobeAltIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { PipeFlow } from "@/components/marketing/pipeKit/PipeFlow";
import { DesktopScreens } from "@/components/marketing/ProductBento";
import { DESKTOP_SETUP_STAGES } from "@/lib/marketing/desktopSetupFlowModel";
import {formatDesktopInstallerSize} from "@/lib/desktop/downloadSize";

type PlatformId = "mac-arm" | "mac-intel" | "windows" | "linux";
type PlatformDetection = PlatformId | "choose";

type ManifestPlatform = "macos-arm" | "macos-intel" | "windows-x64" | "linux-x64";

interface ManifestAsset {
  platform: ManifestPlatform;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  digest: string | null;
  signatureUrl: string | null;
  signed: boolean;
  notarized: boolean;
  installFriction: string;
}

interface ReleaseManifest {
  previousReleases?: Array<{ tag: string; htmlUrl: string; publishedAt: string }>;
  tag?: string;
  htmlUrl?: string;
  assets: Record<ManifestPlatform, ManifestAsset | null>;
  hasAnyAsset: boolean;
  runtimeReady: boolean;
  runtimeMessage?: string;
}

const platformKey: Record<PlatformId, ManifestPlatform> = {
  "mac-arm": "macos-arm",
  "mac-intel": "macos-intel",
  windows: "windows-x64",
  linux: "linux-x64",
};

const platformLabel: Record<PlatformId, string> = {
  "mac-arm": "macOS for Apple Silicon",
  "mac-intel": "macOS for Intel",
  windows: "Windows",
  linux: "Linux",
};

function installerActionLabel(platform: PlatformId, available: boolean) {
  const name = platformLabel[platform];
  return available ? `Download for ${name}` : `Check ${name} availability`;
}

const resolverHref: Record<PlatformId, string> = {
  "mac-arm": "/api/desktop/download?platform=mac-arm",
  "mac-intel": "/api/desktop/download?platform=mac-intel",
  windows: "/api/desktop/download?platform=windows",
  linux: "/api/desktop/download?platform=linux",
};

/** V19 Studio in the Microsoft Store (approved 1 Dec 2026). Store installs are signed and updated by Microsoft. */
export const MICROSOFT_STORE_URL = "https://apps.microsoft.com/detail/9NT5CQGD24GL";

/** One plain line about how this exact file is signed, taken only from the release record. */
export function signingStatus(id: PlatformId, asset: Pick<ManifestAsset, "signed" | "notarized" | "signatureUrl">): string {
  if (id === "mac-arm" || id === "mac-intel") {
    if (asset.signed === true && asset.notarized === true) return "Signed and notarized by Apple";
    return asset.signed === true ? "Signed; notarization not confirmed" : "Signing not confirmed";
  }
  if (id === "windows") {
    if (asset.signed === true) return "Code-signed";
    return asset.signatureUrl ? "Direct installer: GPG-signed, not Authenticode-signed" : "Direct installer: not Authenticode-signed";
  }
  if (asset.signed === true) return "Signed with the Vision XIX Labs release key (GPG)";
  return "Signing not confirmed";
}

const subscribe = () => () => undefined;

function detectPlatform(): PlatformDetection {
  const userAgent = navigator.userAgent.toLowerCase();
  if (userAgent.includes("win")) return "windows";
  if (userAgent.includes("linux")) return "linux";
  // Browser platform strings are not reliable CPU architecture evidence.
  // Keep both Mac installers explicit instead of guessing from "MacIntel".
  return "choose";
}

export function DownloadContent({ cockpit = false }: { cockpit?: boolean }) {
  const detectedPlatform = useSyncExternalStore<PlatformDetection>(subscribe, detectPlatform, () => "choose");
  const [manifest, setManifest] = useState<ReleaseManifest | null>(null);
  const [manifestError, setManifestError] = useState(false);
  const [releaseCheck, setReleaseCheck] = useState(0);
  const checkingRelease = !manifest && !manifestError;
  const showReleaseRetry = manifestError || releaseCheck > 0 ||
    Boolean(manifest && (manifest.runtimeReady !== true || manifest.hasAnyAsset === false));

  function recheckRelease() {
    if (checkingRelease) return;
    setManifest(null);
    setManifestError(false);
    setReleaseCheck(current => current + 1);
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/desktop/release-manifest")
      .then(async (response) => {
        if (!response.ok) throw new Error("Release manifest unavailable");
        return response.json();
      })
      .then((body) => {
        if (body?.ok !== true || !body.data || typeof body.data !== "object"
          || !body.data.assets || typeof body.data.assets !== "object" || Array.isArray(body.data.assets)) {
          throw new Error("Release manifest unavailable");
        }
        if (!cancelled) setManifest(body.data as ReleaseManifest);
      })
      .catch(() => {
        if (!cancelled) setManifestError(true);
      });
    return () => { cancelled = true; };
  }, [releaseCheck]);

  const detectedAsset = detectedPlatform === "choose" ? null : manifest?.assets[platformKey[detectedPlatform]] ?? null;
  const downloadReady = Boolean(manifest?.runtimeReady === true && detectedAsset);
  const primaryHref = detectedPlatform === "choose" ? "#downloads" : downloadReady && detectedAsset
    ? detectedAsset.downloadUrl
    : resolverHref[detectedPlatform];

  const releaseStatus = useMemo(() => {
    if (manifestError) return "Release status unavailable";
    if (!manifest) return "Checking the latest release…";
    if (manifest.runtimeReady !== true) return manifest.runtimeMessage ?? "Desktop sign-in is temporarily unavailable.";
    if (manifest.hasAnyAsset === false) return "No verified desktop installer is currently available.";
    return manifest.tag ? `Latest desktop installer · ${manifest.tag.replace("desktop-v", "v")}` : "Latest desktop installer";
  }, [manifest, manifestError]);

  return (
    <div className={cockpit ? "text-zinc-100" : "axiom-canvas public-download-page min-h-screen text-zinc-100"}>
      {!cockpit && <Navigation />}

      <main className={cockpit ? "max-w-5xl" : undefined}>
        <section className={cockpit ? "mb-6" : "mx-auto max-w-[1280px] px-5 pb-10 pt-24 sm:px-8 sm:pb-14 lg:pt-28 lg:px-10"}>
          <div className={cockpit ? "max-w-3xl" : "grid gap-6 border-b border-white/[0.07] pb-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16"}>
            <div>
            {!cockpit && <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-orange-300">V19 for desktop</p>}
            <h1 className={cockpit ? "text-white" : "mt-5 text-[clamp(2.5rem,5vw,4.5rem)] font-medium leading-[1.05] tracking-tighter text-white"}>
              {cockpit ? "Desktop & provider setup" : <>Work where<br />engineering happens.</>}
            </h1>
            </div>
            <div className={cockpit ? undefined : "lg:pb-2"}>
            <p className={cockpit ? "mt-3 max-w-2xl text-sm leading-6 text-zinc-400" : "max-w-2xl text-base leading-7 text-zinc-400 sm:text-lg"}>
              A focused desktop workspace for governed engineering operations, approvals, execution, and evidence.
            </p>
            <div className={cockpit ? "mt-4 flex flex-wrap items-center gap-2" : "mt-7 flex flex-col gap-3 sm:flex-row sm:items-center"}>
              <a
                href={primaryHref}
                download={downloadReady && detectedAsset ? detectedAsset.fileName : undefined}
                className={cockpit ? "inline-flex h-8 items-center gap-2 rounded-lg bg-zinc-100 px-3 text-xs font-medium text-zinc-900 hover:bg-white" : "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl sm:rounded-full bg-[#f2f2ed] px-6 text-sm font-semibold text-[#11120f] transition hover:bg-white"}
              >
                <ArrowDownTrayIcon className="h-4 w-4" />
                {detectedPlatform === "choose" ? "Choose your installer" : installerActionLabel(detectedPlatform, downloadReady)}
              </a>
              <Link href={cockpit ? "/control/integrations" : "/demo"} className={cockpit ? "inline-flex h-8 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs text-zinc-300 hover:bg-white/5" : "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-white/12 px-6 text-sm font-medium text-zinc-200 transition hover:border-white/25 hover:bg-white/4"}>
                {cockpit ? "Back to integrations" : "Explore the web demo"} <ArrowRightIcon className="h-4 w-4" />
              </Link>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
              <p role="status">{releaseStatus}{detectedAsset ? ` · ${(formatDesktopInstallerSize(detectedAsset.sizeBytes)??"Size unavailable")}` : ""}</p>
              {showReleaseRetry && (
                <button
                  type="button"
                  onClick={recheckRelease}
                  aria-disabled={checkingRelease}
                  className="min-h-11 rounded-sm text-zinc-200 underline underline-offset-4 hover:text-white aria-disabled:text-zinc-400"
                >
                  Recheck release status
                </button>
              )}
            </div>
            </div>
          </div>
        </section>

        {!cockpit && <div className="mx-auto max-w-[1280px] px-5 pb-16 sm:px-8 lg:px-10"><TiltShot src="/images/app/desktop-home-full.webp" alt="The V19 desktop app home screen: top bar with search and a notification bell, a row of tabs, and the four-step Get set up checklist." caption="The V19 desktop app, shown with a sample workspace." /></div>}

        {cockpit && <section aria-label="Provider setup requirements" className="mb-6 rounded-xl border border-white/8 bg-white/1.5 p-5">
          <h2 className="text-sm font-medium text-zinc-100">Connect a provider securely</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-5 text-zinc-400">
            <li>Sign in to V19 using the same account and workspace as this cockpit.</li>
            <li>Review the provider capabilities available in your installed release. A download does not create a cloud connection.</li>
            <li>Complete only the supported authorization flow with your administrator. Provider consent, scopes, credentials, and backend validation are required before a connection becomes active.</li>
          </ol>
          <p className="mt-3 text-xs leading-5 text-zinc-500">Cloud enrollment is not available from this web page. Azure, AWS, and Google Cloud remain setup-required until their supported flow is configured and validated. Source-code capabilities may differ from published installers.</p>
        </section>}
        <section id="downloads" className={cockpit ? "mb-6 scroll-mt-6" : "mx-auto max-w-[1280px] px-5 pb-16 sm:px-8 lg:px-10"}>
          <div className={cockpit ? "mb-3" : "mb-6 border-t border-white/8 pt-8"}>
            <h2 className={cockpit ? "text-sm font-medium text-zinc-100" : "text-2xl font-medium tracking-[-0.035em] text-zinc-100 sm:text-3xl"}>{cockpit ? "Desktop installers" : "Use V19 on your workstation."}</h2>
            <p className={cockpit ? "mt-1 text-xs text-zinc-500" : "mt-2 text-base text-zinc-400"}>One governed workspace on macOS, Windows and Linux. Sizes are download sizes; installed size may differ.</p>
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <DownloadCard
              title="macOS"
              copy="Installers for Apple Silicon and Intel Macs. Review signing details in the release record."
              icon={ComputerDesktopIcon}
              assets={[
                { id: "mac-arm", asset: manifest?.assets["macos-arm"] ?? null },
                { id: "mac-intel", asset: manifest?.assets["macos-intel"] ?? null },
              ]}
              compact={cockpit}
              runtimeReady={manifest?.runtimeReady === true}
            />
            <DownloadCard
              title="Windows"
              copy="The V19 desktop workspace for Windows engineering teams."
              icon={CommandLineIcon}
              assets={[{ id: "windows", asset: manifest?.assets["windows-x64"] ?? null }]}
              compact={cockpit}
              runtimeReady={manifest?.runtimeReady === true}
            />
            <DownloadCard
              title="Linux"
              copy="A portable AppImage for Linux workstations and engineering environments."
              icon={GlobeAltIcon}
              assets={[{ id: "linux", asset: manifest?.assets["linux-x64"] ?? null }]}
              compact={cockpit}
              runtimeReady={manifest?.runtimeReady === true}
            />
          </div>
        </section>

        {!cockpit && <section aria-labelledby="installation-help" className="mx-auto max-w-[1280px] px-5 pb-12 sm:px-8 lg:px-10">
          <div className="rounded-xl border border-white/8 bg-white/1.5 p-5 sm:p-8">
            <h2 id="installation-help" className="text-2xl font-medium tracking-[-0.035em] text-white">Installation and help</h2>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-zinc-400">Installing V19 connects nothing and can’t run anything on its own. After you sign in, you connect the tools you choose, and changes follow your workspace’s approval rules.</p>
            <div className="mt-5 flex flex-col gap-3 text-sm sm:flex-row sm:flex-wrap sm:gap-x-6">
              <Link href="/docs/desktop-install" className="text-zinc-200 underline underline-offset-4 hover:text-white">Desktop installation guide</Link>
              <Link href="/docs/troubleshooting" className="text-zinc-200 underline underline-offset-4 hover:text-white">Troubleshooting</Link>
              <Link href="/docs/approval-workflow" className="text-zinc-200 underline underline-offset-4 hover:text-white">Approval workflow</Link>
            </div>
            <p className="mt-5 text-sm leading-6 text-zinc-400">Need more help? <Link href="/account/help" className="text-zinc-200 underline underline-offset-4 hover:text-white">Account help</Link> if you’re signed in, or <Link href="/contact" className="text-zinc-200 underline underline-offset-4 hover:text-white">contact us</Link>.</p>
            <p className="mt-3 text-xs leading-5 text-zinc-400"><Link href="/support" className="text-zinc-300 underline underline-offset-4 hover:text-white">Founding Supporters</Link> is a separate way to support V19’s development.</p>
          </div>
        </section>}

        {manifest?.previousReleases?.length ? (
          <section aria-labelledby="previous-releases" className={cockpit ? "mb-6" : "mx-auto max-w-[1280px] px-5 pb-12 sm:px-8 lg:px-10"}>
            <h2 id="previous-releases" className={cockpit ? "text-sm font-medium text-zinc-100" : "text-xl font-medium text-zinc-100"}>Previous desktop releases</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">The newest installer is above. Older releases keep their original checksums and signing details. Local development builds are never published.</p>
            <ul className="mt-5 divide-y divide-white/8 border-y border-white/8">
              {manifest.previousReleases.map(release => (
                <li key={release.tag}>
                  <a href={release.htmlUrl} target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-between gap-4 py-3 text-sm text-zinc-200 hover:text-white">
                    <span>{release.tag.replace("desktop-v", "v")}</span>
                    <span className="inline-flex items-center gap-2 text-zinc-400">Release and downloads <ArrowRightIcon aria-hidden="true" className="h-4 w-4" /></span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className={cockpit ? "rounded-xl border border-white/8 bg-white/1.5" : "border-y border-white/[0.07] bg-[#131313]"}>
          <div className={cockpit ? "grid gap-4 p-5" : "mx-auto grid max-w-[1280px] gap-8 px-5 py-12 sm:px-8 md:grid-cols-[1fr_auto] md:items-center lg:px-10"}>
            <div>
              <p className="text-[11px] uppercase tracking-[0.2em] text-orange-300">Release integrity</p>
              <h2 className={cockpit ? "mt-2 text-sm font-medium text-zinc-100" : "mt-4 text-2xl font-medium tracking-[-0.035em] text-white sm:text-3xl"}>Every download resolves from the live release manifest.</h2>
              <p className={cockpit ? "mt-2 max-w-2xl text-xs leading-5 text-zinc-500" : "mt-4 max-w-2xl leading-7 text-zinc-400"}>Check checksums and signatures in the release record where provided. Signing labels report the manifest; they do not replace verifying locally.</p>
            </div>
            <div className="space-y-3 text-sm text-zinc-400">
              <p className="flex items-center gap-3"><ShieldCheckIcon className="h-5 w-5 text-zinc-400" /> Review signing and notarization per installer</p>
              <p className="flex items-center gap-3"><ShieldCheckIcon className="h-5 w-5 text-orange-300" /> Review published SHA-256 digests</p>
              {manifest?.htmlUrl ? <a href={manifest.htmlUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-zinc-200 hover:text-white">View release record <ArrowRightIcon className="h-4 w-4" /></a> : null}
            </div>
          </div>
        </section>
        {!cockpit && (
          <section aria-labelledby="desktop-setup-flow" className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 lg:px-10">
            <h2 id="desktop-setup-flow" className="text-2xl font-medium tracking-[-0.03em] text-white sm:text-3xl">From download to your first governed action</h2>
            <p className="mt-3 max-w-3xl text-[15px] leading-7 text-zinc-400">Five steps, each handing something specific to the next. Installing connects nothing; sign-in happens in your browser.</p>
            <div className="mt-8"><PipeFlow stages={DESKTOP_SETUP_STAGES} label="From download to your first governed action" /></div>
          </section>
        )}
        {!cockpit && <ScreenShowcase eyebrow="What you are installing" title="The V19 desktop app." lead="macOS, Windows and Linux. One top bar, one row of tabs, and everything that needs you a click away. Real screens with a sample workspace." marquee={false} />}
        {!cockpit && <div className="mx-auto max-w-[1280px] px-5 sm:px-8 lg:px-10"><DesktopScreens /></div>}
      </main>

      {!cockpit && <Footer />}
    </div>
  );
}

function DownloadCard({
  title,
  copy,
  icon: Icon,
  assets,
  runtimeReady,
  compact = false,
}: {
  title: string;
  copy: string;
  icon: typeof ComputerDesktopIcon;
  assets: Array<{ id: PlatformId; asset: ManifestAsset | null }>;
  runtimeReady: boolean;
  compact?: boolean;
}) {
  return (
    <article className="overflow-hidden rounded-xl border border-white/8 bg-[#151515]">
      <div className={compact ? "flex items-center justify-between border-b border-white/[0.07] px-4 py-3" : "flex items-center justify-between border-b border-white/[0.07] px-5 py-4"}>
        <span className="text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-400">Desktop installer</span>
        <Icon aria-hidden="true" className="h-5 w-5 text-zinc-400" />
      </div>
      <div className={compact ? "p-4" : "p-5"}>
        <h3 className={compact ? "text-sm font-medium text-zinc-100" : "text-xl font-medium text-white"}>{title}</h3>
        <p className={compact ? "mt-2 min-h-12 text-xs leading-5 text-zinc-500" : "mt-2 min-h-12 text-sm leading-6 text-zinc-400"}>{copy}</p>
        <div className={compact ? "mt-4 flex flex-col gap-2" : "mt-6 flex flex-col gap-2"}>
          {assets.map(({ id, asset }) => {
            const available = runtimeReady && Boolean(asset);
            return (
              <div key={id}>
              {id === "windows" && <>
                <a
                  href={MICROSOFT_STORE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={compact ? "inline-flex h-8 w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 px-2 text-xs font-medium text-zinc-900 hover:bg-white" : "inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-lg bg-[#efefea] px-4 text-sm font-medium text-[#11120f] transition hover:bg-white"}
                >
                  <ArrowDownTrayIcon className="h-4 w-4" />
                  Get it from the Microsoft Store
                </a>
                <p className="mt-2 text-[11px] leading-5 text-zinc-400">Installed and kept up to date by Microsoft. Microsoft signs the Store edition, so Windows shows no SmartScreen or &ldquo;unknown publisher&rdquo; warning. Recommended for almost everyone.</p>
                <p className="mt-4 mb-2 text-[11px] leading-5 text-zinc-400">Can&rsquo;t use the Store (offline PCs, Intune or Configuration Manager)? Use the direct installer. Opened by hand, it shows &ldquo;Windows protected your PC&rdquo; because it isn&rsquo;t Authenticode-signed; choose <strong className="font-medium text-zinc-300">More info</strong> → <strong className="font-medium text-zinc-300">Run anyway</strong>. Check its SHA-256 and GPG signature first.</p>
              </>}
              <a
                href={available && asset ? asset.downloadUrl : resolverHref[id]}
                download={available && asset ? asset.fileName : undefined}
                className={id === "windows"
                  ? (compact ? "inline-flex h-8 w-full items-center justify-center gap-2 rounded-lg border border-white/15 px-2 text-xs font-medium text-zinc-200 hover:border-white/30 hover:text-white" : "inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-lg border border-white/15 px-4 text-sm font-medium text-zinc-200 transition hover:border-white/30 hover:text-white")
                  : (compact ? "inline-flex h-8 w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 px-2 text-xs font-medium text-zinc-900 hover:bg-white" : "inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-lg bg-[#efefea] px-4 text-sm font-medium text-[#11120f] transition hover:bg-white")}
              >
                <ArrowDownTrayIcon className="h-4 w-4" />
                {installerActionLabel(id, available)}
              </a>
              {asset&&<p className="mt-2 break-all text-[11px] leading-5 text-zinc-400" title={Number.isSafeInteger(asset.sizeBytes)&&asset.sizeBytes>0?`${asset.sizeBytes.toLocaleString('en-US')} bytes`:undefined}>{formatDesktopInstallerSize(asset.sizeBytes)??'Size unavailable'} download · {asset.fileName}</p>}
              {asset ? <p className="mt-2 text-[11px] leading-5 text-zinc-400">{platformLabel[id]} · {signingStatus(id, asset)}</p> : null}
              {asset?.installFriction ? <p className="mt-1 text-[11px] leading-5 text-zinc-400">{asset.installFriction}</p> : null}
              </div>
            );
          })}
        </div>
      </div>
    </article>
  );
}


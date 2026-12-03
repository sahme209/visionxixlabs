import type { Metadata } from "next";
import { loadDesktopReleaseItems, loadMergedPrItems } from "@/lib/marketing/changelogSources.server";
import { ChangelogView } from "./ChangelogView";

export const metadata: Metadata = {
  title: "What's new · V19",
  description: "Recent V19 releases and improvements to the desktop app, website and cockpit, dated when they became available.",
  alternates: { types: { "application/atom+xml": "/changelog/feed.xml" } },
};
export const revalidate = 3600;

export default async function ChangelogPage() {
  const [prItems, releases] = await Promise.all([loadMergedPrItems(), loadDesktopReleaseItems()]);
  return <ChangelogView prItems={prItems} releases={releases} />;
}

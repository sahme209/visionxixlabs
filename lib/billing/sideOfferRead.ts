/**
 * Server read for the side-menu card (lib/billing/sideOffer.ts). Each source is optional: one that
 * cannot be read simply offers nothing, so a failed read never shows a wrong card. Paid sources are
 * read only for owners and admins, the people who can buy.
 */
import "server-only";
import { hostedRunnersLive, hostedSpeed, rateLabel } from "@/lib/ci/hostedRunners";
import { prisma } from "@/lib/db";
import { readCurrentAIAllowance } from "@/lib/billing/currentAIAllowance";
import { creditPacksOnSale } from "@/lib/billing/desktopStatementRead";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { sideOffers, type SideOffer, type SideOfferFacts } from "@/lib/billing/sideOffer";
import { managedServersLive } from "@/lib/hosting/managedServers";
import { managedAwsConfig } from "@/lib/hosting/managedServerAws";
import { appsWithoutServer, countOwnHostingServers } from "@/lib/hosting/managedServerStore";
import { archiveGap, archiveOffer, sealedArchiveOpenTo } from "@/lib/audit/sealedArchive";
import { sealedArchiveStatus } from "@/lib/audit/sealedArchiveStore";
import { auditRetention } from "@/lib/audit/retentionServer";

export async function readSideOffers(organizationId: string, opts: { canManage: boolean; now?: Date }): Promise<SideOffer[]> {
  const now = opts.now ?? new Date();
  const checkoutOpen = isSelfServiceBillingEnabled() && creditCheckoutMode() !== null;
  const paid = opts.canManage;

  const credit = paid ? readCurrentAIAllowance(prisma, organizationId, now).then((a) => a.available
    ? { usedCents: a.usedCents, leftCents: a.includedRemainingCents, packs: creditPacksOnSale(), checkoutOpen }
    : null).catch(() => null) : null;

  const servers = paid && checkoutOpen && managedServersLive(process.env, now) && managedAwsConfig() !== null
    ? Promise.all([appsWithoutServer(organizationId), countOwnHostingServers(organizationId)])
      .then(([waitingApps, ownServers]) => ({ offered: true, waitingApps, ownServers })).catch(() => null)
    : null;

  const archive = paid && checkoutOpen ? (async () => {
    const [status, retention, enabledStreams] = await Promise.all([
      sealedArchiveStatus(organizationId, now),
      auditRetention.view(organizationId),
      prisma.auditStream.count({ where: { organizationId, enabled: true } }),
    ]);
    const input = { retentionDays: retention?.policy.retentionDays ?? null, stoppedBy: retention?.next.stoppedBy ?? "", enabledStreams };
    const offer = archiveOffer({ live: sealedArchiveOpenTo(status.state), state: status.state, ...input });
    const cutoff = retention?.next.cutoff ?? null;
    return { gap: offer === "full" ? archiveGap({ ...input, cutoff }) : null, cutoff };
  })().catch(() => null) : null;

  const liveTruth = paid ? Promise.all([
    prisma.watchService.count({ where: { organizationId } }),
    prisma.liveTruthSource.count({ where: { organizationId } }),
  ]).then(([services, withAddress]) => ({ enabled: process.env.V19_LIVE_TRUTH !== "off", services, withAddress })).catch(() => null) : null;

  const tests = paid ? (async () => {
    const [queued, dropped, ciServers, servers] = await Promise.all([
      prisma.ciJob.findMany({ where: { organizationId, status: "queued", createdAt: { lte: new Date(now.getTime() - 10 * 60_000) } }, distinct: ["owner", "name"], take: 20, select: { owner: true, name: true } }),
      prisma.ciJob.findMany({ where: { organizationId, status: "cancelled", reason: "no_runner_available", finishedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, distinct: ["owner", "name"], take: 20, select: { owner: true, name: true } }),
      prisma.hostingServer.count({ where: { organizationId, status: { in: ["active", "pending"] }, ciEnabled: true } }),
      prisma.hostingServer.count({ where: { organizationId, status: { in: ["active", "pending"] } } }),
    ]);
    const waitingRepos = [...new Set([...queued, ...dropped].map((j) => `${j.owner}/${j.name}`))];
    const managedOffered = checkoutOpen && managedServersLive(process.env, now) && managedAwsConfig() !== null;
    const hostedLive = hostedRunnersLive(process.env, now);
    const hostedOn = hostedLive ? Boolean((await prisma.hostedRunnerSetting.findUnique({ where: { organizationId }, select: { enabled: true } }))?.enabled) : false;
    const hosted = { offered: hostedLive, on: hostedOn, rate: rateLabel(hostedSpeed("standard")) };
    return { waitingRepos, ciServers, servers, managedOffered, hosted };
  })().catch(() => null) : null;

  const facts: SideOfferFacts = {
    now, canManage: opts.canManage,
    credit: await credit, servers: await servers, archive: await archive, liveTruth: await liveTruth, tests: await tests,
  };
  return sideOffers(facts);
}

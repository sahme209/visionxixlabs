import type { GvItem, GvSector } from "../gravity";

export const GV_DESKTOP_SECTORS: readonly GvSector[] = [
  { id: "approval", label: "Approvals", tone: "wait" },
  { id: "failed_run", label: "Failed deploys", tone: "bad" },
  { id: "ticket", label: "Your tickets", tone: "run" },
  { id: "change", label: "Unapproved changes", tone: "bad" },
];

const ago = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

/** Seven waiting things with known ages, longest wait 19 hours. */
export function gravityFixture(now: Date): GvItem[] {
  return [
    { id: "change:1", sector: "change", title: "dana.k changed sg-0a41 inbound rule", detail: "production", since: ago(now, 1140) },
    { id: "approval:1", sector: "approval", title: "Approve a deploy of acme/payments-api", detail: "asked by m.ortiz", since: ago(now, 370) },
    { id: "ticket:1", sector: "ticket", title: "Checkout latency above 2 s", detail: "mitigated", since: ago(now, 220) },
    { id: "run:1", sector: "failed_run", title: "Deploy of acme/web@main failed", detail: "staging", since: ago(now, 115) },
    { id: "gateway:1", sector: "approval", title: "Release Agent asks to restart worker pool", detail: "production", since: ago(now, 48) },
    { id: "change:2", sector: "change", title: "terraform-ci changed iam role deploy-bot", detail: "production", since: ago(now, 22) },
    { id: "change:3", sector: "change", title: "j.lee changed RDS parameter group", detail: "staging", since: ago(now, 4) },
  ];
}

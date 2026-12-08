/**
 * The public "If you leave V19" page (/trust/leaving), the trust profile's portability section and
 * the questionnaire all read from here, so the promise is written once. Every statement must match
 * the Terms (sections 5, 6 and 14) and what the product does today. Escrow is offered on request:
 * no escrow agent is signed, so never describe one as in place.
 */
export const LEAVING_LAST_REVIEWED = "2026-12-08";

export interface LeavingStep {
  id: string;
  title: string;
  body: string;
  href?: string;
  linkText?: string;
}

export const LEAVING_STEPS: ReadonlyArray<LeavingStep> = [
  {
    id: "export",
    title: "Download everything",
    body: "A workspace owner opens Audit & Security in the cockpit and downloads the full export: every record for the workspace as a ZIP, with no row limit and a SHA-256 checksum for each file. You can do this any day, not only when you leave, and as often as you like.",
    href: "/docs/audit-logs#workspace-export",
    linkText: "Export guide",
  },
  {
    id: "disconnect",
    title: "Cut every connection",
    body: "Uninstall the V19 GitHub App from your organization in GitHub's settings, which removes its access to your repositories at once. Revoke API keys and delete webhook endpoints in the cockpit, remove cloud roles you created for V19, and sign out of or uninstall the desktop app. Then rotate any secret you shared with V19.",
    href: "/docs/api-keys",
    linkText: "API keys guide",
  },
  {
    id: "close",
    title: "Close the workspace",
    body: "A workspace owner can delete it themselves in cockpit Settings → Security: 7 days to change your mind, then every record is removed and the owners get a signed receipt. Or ask us to close it from the contact page. After it closes we keep its data for 30 days so you can still export it, then delete it from active systems within a further 60 days, or within 30 days of your written request if you ask sooner. Copies in database restore history expire on the provider's normal schedule. Records we must keep by law, or for billing and security, are the only exception.",
    href: "/terms#customer-data",
    linkText: "Terms, section 6",
  },
  {
    id: "refund",
    title: "Get unused credit back",
    body: "Unused paid credit, including an annual commitment, is refundable on request within 30 days of purchase. If we end the service for convenience or because we broke the Terms, we refund all unused paid credit. Bonus and promotional credit has no cash value.",
    href: "/terms#term",
    linkText: "Terms, section 14",
  },
];

export const SOURCE_ESCROW = {
  available: "on_request" as const,
  agentSigned: false,
  summary:
    "For customers with an annual commitment, we will place the V19 source code with an independent escrow agent, so you can keep running V19 if we stop operating or stop supporting the product.",
  points: [
    "Offered on request to annual-commitment customers. Ask from the contact page and we agree the terms with you in writing.",
    "Release conditions are agreed with you, typically if we stop trading or stop supporting V19.",
    "The deposit is the source for the hosted service and desktop app, with build instructions, updated on an agreed schedule.",
    "You can choose the escrow agent. The agent's fee is agreed in the escrow agreement.",
  ],
  statusText: "No escrow agent is signed yet and no deposit has been made. Escrow starts when the first customer asks for it.",
};

/**
 * Pure checks behind Settings forms, so a disabled Save button always says why (and tests can prove it).
 */
import { PUBLIC_EMAIL_DOMAINS } from "../../../lib/identity/publicEmailDomains";

/** One label for the workspace plan: "14-day trial" plus status "trialing" reads as one thing, not "14-day trial / trialing". */
export function planSummary(plan: { label: string; status: string }): { value: string; detail: string } {
  const status = plan.status.replaceAll("_", " ").trim();
  const label = plan.label.trim();
  const trial = /trial/i.test(label) && /^trial(ing)?$/i.test(status);
  if (trial) return { value: label, detail: "Active trial" };
  if (status && label.toLowerCase().includes(status.toLowerCase())) return { value: label, detail: "Current plan" };
  return { value: label, detail: status ? status.charAt(0).toUpperCase() + status.slice(1) : "Current plan" };
}

const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** What is missing or wrong in the new identity provider form, in the order fields appear. Empty when it can be saved. */
export function identityProviderProblems(input: { protocol: string; issuer: string; metadataDocument: string; domains: string; claimKey: string; claimValue: string }): string[] {
  const problems: string[] = [];
  const issuer = input.issuer.trim();
  if (!issuer) problems.push(input.protocol === "saml" ? "Enter the entity ID (an https URL or urn:)." : "Enter the issuer URL.");
  else if (input.protocol === "saml" ? !(isHttpsUrl(issuer) || /^urn:[a-z0-9][a-z0-9-]{0,31}:\S+$/i.test(issuer)) : !isHttpsUrl(issuer)) {
    problems.push(input.protocol === "saml" ? "The entity ID must be an https:// URL or a urn: name." : "The issuer must be an https:// URL, such as https://idp.acme.com.");
  }
  const metadata = input.metadataDocument.trim();
  if (!metadata) problems.push(input.protocol === "saml" ? "Paste the SAML metadata XML." : "Paste the OIDC discovery document (JSON).");
  else if (input.protocol === "oidc") {
    try { const parsed = JSON.parse(metadata) as unknown; if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) problems.push("The OIDC discovery document must be a JSON object."); }
    catch { problems.push("The OIDC discovery document isn't valid JSON."); }
  } else if (!/<\s*(\w+:)?EntityDescriptor\b/.test(metadata)) problems.push("The SAML metadata must be XML with an EntityDescriptor.");
  const domains = input.domains.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
  if (domains.length === 0) problems.push("Add at least one managed domain, such as acme.com.");
  const invalid = domains.filter((d) => !DOMAIN.test(d));
  if (invalid.length) problems.push(`Not a domain: ${invalid.join(", ")}.`);
  const personal = domains.filter((d) => PUBLIC_EMAIL_DOMAINS.has(d));
  if (personal.length) problems.push(`Personal email domains can't be managed: ${personal.join(", ")}. Use your company's own domain.`);
  if (!input.claimKey.trim()) problems.push("Enter the claim key, such as groups.");
  if (!input.claimValue.trim()) problems.push("Enter the claim value that maps to the role, such as axiom-admins.");
  return problems;
}

function isHttpsUrl(value: string): boolean {
  try { const u = new URL(value); return u.protocol === "https:" && Boolean(u.hostname) && !u.username && !u.password; } catch { return false; }
}

/** Same rules the service applies when it saves a deploy target (lib/releaseops/deploymentTargetResponder.ts). */
export const AWS_REGION = /^[a-z]{2}-[a-z]+-\d$/;
const ROLE_ARN = /^arn:aws:iam::\d{12}:role\/[\w+=,.@-]{1,64}$/;
const SAFE_NAME = /^[A-Za-z0-9._-]{1,255}$/;

/** What is wrong with an ECS deploy target before it can be saved. Empty when it can be saved. */
export function deployTargetProblems(input: { roleArn: string; region: string; ecsCluster: string; ecsService: string }): string[] {
  const problems: string[] = [];
  const roleArn = input.roleArn.trim(), region = input.region.trim(), cluster = input.ecsCluster.trim(), service = input.ecsService.trim();
  if (!roleArn) problems.push("Enter the IAM role ARN.");
  else if (!ROLE_ARN.test(roleArn)) problems.push("The role ARN should look like arn:aws:iam::123456789012:role/v19-deploy.");
  if (!region) problems.push("Enter the AWS region.");
  else if (!AWS_REGION.test(region)) problems.push(`"${region}" isn't an AWS region. Use a region such as us-east-1.`);
  if (!cluster) problems.push("Enter the ECS cluster name.");
  else if (!SAFE_NAME.test(cluster)) problems.push("The ECS cluster name uses letters, digits, dots, hyphens and underscores.");
  if (!service) problems.push("Enter the ECS service name.");
  else if (!SAFE_NAME.test(service)) problems.push("The ECS service name uses letters, digits, dots, hyphens and underscores.");
  return problems;
}

/** Why "Add policy" is disabled, in plain words. Empty when it can be added. */
export function branchPolicyBlockers(input: { repositoryId: string; environmentId: string; branchPattern: string; isProduction: boolean; promotionFromEnvironmentId: string }): string[] {
  const out: string[] = [];
  if (!input.repositoryId) out.push("Choose a repository.");
  if (!input.environmentId) out.push("Choose an environment.");
  if (!input.branchPattern.trim()) out.push("Enter a branch pattern, such as main or release/*.");
  if (input.isProduction && !input.promotionFromEnvironmentId) out.push("Production policies must promote from an earlier environment: choose one under \"Promote only after a successful deploy in\".");
  return out;
}

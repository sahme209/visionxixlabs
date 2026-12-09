import "server-only";

import { prisma } from "@/lib/db";
import { isConcreteGatewayModelId } from "@/lib/ai/gatewayModelCatalog";
import { TOOL_REGISTRY } from "./tools";
import { APP_CONTROL_MODES, type AppControlMode } from "./appControl";

const TOOL_NAMES = new Set(TOOL_REGISTRY.map((tool) => tool.name));

export interface WorkspaceAgentIdentityPolicy {
  organizationId: string;
  displayName: string;
  enabled: boolean;
  allowedTools: string[];
  /**
   * Build mode: writes to the Agent's own v19/* working branches run without a
   * per-action approval. False when the admin turned it off or storage for the
   * setting is not ready yet (fail closed to approvals).
   */
  devBranchWrites: boolean;
  /**
   * App control: the Agent may operate the V19 desktop app's screens for the person.
   * "off" (default, and whenever storage is not ready), "ask" (the person confirms each run)
   * or "auto" (runs straight away with a Stop button).
   */
  appControl: AppControlMode;
  /**
   * Background goals: a person in Build mode may ask the Agent to keep working toward a goal with
   * no desktop session open (lib/axiom/agentRuntime/goals.ts). Off by default and whenever storage
   * for the setting is not ready; the admin turns it on.
   */
  backgroundGoals: boolean;
  /** Approvers may hand deploy approvals to the Agent (Governance → Agent hand-offs). Offers the chat tool offer_approval_handoff. */
  approvalHandoffs?: boolean;
  /**
   * The approved gateway model background goal steps run on, usually a cheaper one. Null (the
   * default, and whenever storage for the setting is not ready) means the same model as the Agent.
   */
  backgroundModel: string | null;
  updatedAt: string;
  updatedBy: string;
}

const IDENTITY_COLUMNS = { organizationId: true, displayName: true, enabled: true, allowedTools: true, updatedAt: true, updatedBy: true } as const;

/** Read separately so the Agent keeps working before the column's migration runs. */
export async function readDevBranchWrites(organizationId: string): Promise<boolean> {
  try {
    const row = await prisma.workspaceAgentIdentity.findUnique({ where: { organizationId }, select: { devBranchWrites: true } });
    return row?.devBranchWrites === true;
  } catch {
    return false;
  }
}

/** Read separately, like Build mode, so the Agent keeps working before the column's migration runs. */
export async function readBackgroundGoals(organizationId: string): Promise<boolean> {
  try {
    const row = await prisma.workspaceAgentIdentity.findUnique({ where: { organizationId }, select: { backgroundGoals: true } });
    return row?.backgroundGoals === true;
  } catch {
    return false;
  }
}

/** Read separately, like the goals switch, so the Agent keeps working before the hand-offs migration runs. */
export async function readApprovalHandoffs(organizationId: string): Promise<boolean> {
  try {
    const row = await prisma.workspaceAgentIdentity.findUnique({ where: { organizationId }, select: { approvalHandoffs: true } });
    return row?.approvalHandoffs === true;
  } catch {
    return false;
  }
}

/** Read separately, like the goals switch. A stored value that is not a concrete gateway model reads as "same as the Agent". */
export async function readBackgroundModel(organizationId: string): Promise<string | null> {
  try {
    const row = await prisma.workspaceAgentIdentity.findUnique({ where: { organizationId }, select: { backgroundModel: true } });
    return isConcreteGatewayModelId(row?.backgroundModel) ? row!.backgroundModel! : null;
  } catch {
    return null;
  }
}

async function readAppControl(organizationId: string): Promise<AppControlMode> {
  try {
    const row = await prisma.workspaceAgentIdentity.findUnique({ where: { organizationId }, select: { appControl: true } });
    return APP_CONTROL_MODES.includes(row?.appControl as AppControlMode) ? row!.appControl as AppControlMode : "off";
  } catch {
    return "off";
  }
}

const isAppControlMode = (value: unknown): value is AppControlMode => typeof value === "string" && APP_CONTROL_MODES.includes(value as AppControlMode);

function normalizeTools(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const tools: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !TOOL_NAMES.has(item)) return null;
    if (!tools.includes(item)) tools.push(item);
  }
  return tools;
}

export function normalizeAgentIdentityInput(input: {
  displayName?: unknown;
  enabled?: unknown;
  allowedTools?: unknown;
  devBranchWrites?: unknown;
  appControl?: unknown;
  backgroundGoals?: unknown;
  backgroundModel?: unknown;
}): { displayName: string; enabled: boolean; allowedTools: string[]; devBranchWrites?: boolean; appControl?: AppControlMode; backgroundGoals?: boolean; backgroundModel?: string | null } | null {
  const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
  if (!displayName || displayName.length > 80 || typeof input.enabled !== "boolean") return null;
  const allowedTools = normalizeTools(input.allowedTools);
  if (!allowedTools || (input.enabled && allowedTools.length === 0)) return null;
  if (input.devBranchWrites !== undefined && typeof input.devBranchWrites !== "boolean") return null;
  if (input.appControl !== undefined && !isAppControlMode(input.appControl)) return null;
  if (input.backgroundGoals !== undefined && typeof input.backgroundGoals !== "boolean") return null;
  // Absent leaves the saved choice alone; null or "" means "same as the Agent".
  const backgroundModel = input.backgroundModel === undefined ? undefined : input.backgroundModel === null || input.backgroundModel === "" ? null : input.backgroundModel;
  if (typeof backgroundModel === "string" && !isConcreteGatewayModelId(backgroundModel)) return null;
  if (backgroundModel !== undefined && backgroundModel !== null && typeof backgroundModel !== "string") return null;
  return { displayName, enabled: input.enabled, allowedTools, ...(typeof input.devBranchWrites === "boolean" ? { devBranchWrites: input.devBranchWrites } : {}), ...(isAppControlMode(input.appControl) ? { appControl: input.appControl } : {}), ...(typeof input.backgroundGoals === "boolean" ? { backgroundGoals: input.backgroundGoals } : {}), ...(backgroundModel !== undefined ? { backgroundModel: backgroundModel as string | null } : {}) };
}

export async function readWorkspaceAgentIdentity(organizationId: string): Promise<WorkspaceAgentIdentityPolicy | null> {
  const row = await prisma.workspaceAgentIdentity.findUnique({ where: { organizationId }, select: IDENTITY_COLUMNS });
  if (!row) return null;
  return {
    organizationId: row.organizationId,
    displayName: row.displayName,
    enabled: row.enabled,
    allowedTools: normalizeTools(row.allowedTools) ?? [],
    devBranchWrites: await readDevBranchWrites(organizationId),
    appControl: await readAppControl(organizationId),
    backgroundGoals: await readBackgroundGoals(organizationId),
    approvalHandoffs: await readApprovalHandoffs(organizationId),
    backgroundModel: await readBackgroundModel(organizationId),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

export async function saveWorkspaceAgentIdentity(input: {
  organizationId: string;
  displayName: string;
  enabled: boolean;
  allowedTools: string[];
  devBranchWrites?: boolean;
  appControl?: AppControlMode;
  backgroundGoals?: boolean;
  backgroundModel?: string | null;
  updatedBy: string;
}): Promise<WorkspaceAgentIdentityPolicy> {
  const normalized = normalizeAgentIdentityInput(input);
  if (!normalized) throw new Error("invalid_agent_identity_policy");
  const { devBranchWrites, appControl, backgroundGoals, backgroundModel, ...identity } = normalized;
  const row = await prisma.workspaceAgentIdentity.upsert({
    where: { organizationId: input.organizationId },
    create: { organizationId: input.organizationId, ...identity, updatedBy: input.updatedBy },
    update: { ...identity, updatedBy: input.updatedBy },
    select: IDENTITY_COLUMNS,
  });
  if (devBranchWrites !== undefined) {
    // A storage error here is reported, never hidden: the admin asked for a
    // specific Build mode setting and must not be told it was saved.
    await prisma.workspaceAgentIdentity.update({ where: { organizationId: input.organizationId }, data: { devBranchWrites }, select: { organizationId: true } });
  }
  if (appControl !== undefined) {
    const write = prisma.workspaceAgentIdentity.update({ where: { organizationId: input.organizationId }, data: { appControl }, select: { organizationId: true } });
    // Turning it on must be confirmed. "Off" is already what a workspace without the column
    // reads as, so a missing column before the migration runs is not an error for it.
    if (appControl === "off") await write.catch(() => undefined);
    else await write;
  }
  if (backgroundGoals !== undefined) {
    const write = prisma.workspaceAgentIdentity.update({ where: { organizationId: input.organizationId }, data: { backgroundGoals }, select: { organizationId: true } });
    // Same rule as app control: turning it on must be confirmed, off is what a missing column reads as.
    if (backgroundGoals) await write;
    else await write.catch(() => undefined);
  }
  if (backgroundModel !== undefined) {
    const write = prisma.workspaceAgentIdentity.update({ where: { organizationId: input.organizationId }, data: { backgroundModel }, select: { organizationId: true } });
    // Choosing a model must be confirmed. "Same as the Agent" is what a missing column reads as.
    if (backgroundModel) await write;
    else await write.catch(() => undefined);
  }
  return {
    organizationId: row.organizationId,
    displayName: row.displayName,
    enabled: row.enabled,
    allowedTools: normalizeTools(row.allowedTools) ?? [],
    devBranchWrites: await readDevBranchWrites(input.organizationId),
    appControl: await readAppControl(input.organizationId),
    backgroundGoals: await readBackgroundGoals(input.organizationId),
    approvalHandoffs: await readApprovalHandoffs(input.organizationId),
    backgroundModel: await readBackgroundModel(input.organizationId),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

export function agentToolCatalog() {
  return TOOL_REGISTRY.map(({ name, description, riskLevel }) => ({ name, description, riskLevel }));
}

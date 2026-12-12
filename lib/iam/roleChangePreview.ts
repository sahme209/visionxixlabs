/**
 * Role change preview: before an admin presses "Change role", say exactly what the person gains and
 * loses. Pure: no I/O, no clock. Drawn by components/cockpit/RoleChangeForm.tsx on Members → People.
 *
 * It uses the same layers as the access map and the request checks (lib/iam/accessMap.ts):
 * the built-in role, then a custom role that only removes. A time-limited elevation does not change
 * with the role, so the preview says which losses it still covers and until when. The save itself
 * (/api/team/role) still decides; this only explains.
 */

import { BYPASS_COMFORT, type AmCapability, type AmMember } from "./accessMap";
import { customRoleApplies } from "@/lib/desktop/customRoleCapabilities";

const BYPASS = "deploy:production_bypass";

export interface RoleChangeInput {
  member: AmMember;
  to: string;
  capabilities: AmCapability[];
  roleCapabilities: Record<string, readonly string[]>;
  roleLabels: Record<string, string>;
  /** People other than this member who can bypass production gates right now. null = couldn't be worked out. */
  otherBypassHolders: number | null;
}

export interface RoleChangeNote { tone: "bad" | "wait" | "info"; text: string }

export interface RoleChangePreview {
  changed: boolean;
  gains: AmCapability[];
  losses: AmCapability[];
  /** Capabilities the new role includes that the member's custom role keeps removed. */
  keptOff: AmCapability[];
  sentence: string;
  notes: RoleChangeNote[];
}

function list(caps: AmCapability[]): string {
  const words = caps.map((c) => c.label.toLowerCase());
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export function previewRoleChange(input: RoleChangeInput): RoleChangePreview {
  const { member, to } = input;
  const label = (r: string) => input.roleLabels[r] ?? r;
  const removed = new Set(member.customRole?.removed ?? []);
  // A move to owner or admin clears the custom role (they keep their full role).
  const clearsCustom = !!member.customRole && !customRoleApplies(to);
  const removedIn = (r: string) => (r === to && clearsCustom ? new Set<string>() : removed);
  const roleHas = (r: string, id: string) => (input.roleCapabilities[r] ?? []).includes(id);
  const settled = (r: string, id: string) => roleHas(r, id) && !removedIn(r).has(id);

  if (to === member.role) {
    return { changed: false, gains: [], losses: [], keptOff: [], sentence: `Still ${label(to)}. Nothing changes.`, notes: [] };
  }

  const gains = input.capabilities.filter((c) => settled(to, c.id) && !settled(member.role, c.id));
  const losses = input.capabilities.filter((c) => !settled(to, c.id) && settled(member.role, c.id));
  const keptOff = input.capabilities.filter((c) => roleHas(to, c.id) && !roleHas(member.role, c.id) && removedIn(to).has(c.id));

  let sentence: string;
  if (gains.length && losses.length) sentence = `As ${label(to)} they gain ${list(gains)}, and lose ${list(losses)}.`;
  else if (gains.length) sentence = `As ${label(to)} they gain ${list(gains)}.`;
  else if (losses.length) sentence = `As ${label(to)} they lose ${list(losses)}.`;
  else sentence = `As ${label(to)} nothing they can do changes.`;

  const notes: RoleChangeNote[] = [];
  if (clearsCustom) {
    notes.push({ tone: "info", text: `Their custom role ${member.customRole!.name} ends: owners and admins keep their full role.` });
  }
  if (keptOff.length && member.customRole) {
    notes.push({ tone: "info", text: `Their custom role ${member.customRole.name} still removes ${list(keptOff)}.` });
  }
  if (member.elevation && losses.length) {
    const held = losses.filter((c) => roleHas(member.elevation!.role, c.id));
    if (held.length) {
      const kind = member.elevation.breakGlass ? "break-glass" : "time-limited";
      notes.push({ tone: "wait", text: `Their ${kind} ${label(member.elevation.role)} access keeps ${list(held)} until ${member.elevation.endsAt.slice(11, 16)} UTC. End it on Privileged access to take it away now.` });
    }
  }
  if (gains.some((c) => c.id === BYPASS)) {
    if (input.otherBypassHolders === null) {
      notes.push({ tone: "wait", text: "V19 couldn't count who else can bypass production gates right now." });
    } else {
      const total = input.otherBypassHolders + 1;
      notes.push({
        tone: total > BYPASS_COMFORT ? "bad" : "info",
        text: total > BYPASS_COMFORT
          ? `That makes ${total} people who can bypass production gates, more than ${BYPASS_COMFORT}.`
          : `That makes ${total} ${total === 1 ? "person" : "people"} who can bypass production gates.`,
      });
    }
  }
  return { changed: true, gains, losses, keptOff, sentence, notes };
}
